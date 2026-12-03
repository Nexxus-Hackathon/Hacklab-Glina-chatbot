"""Reescrita do alerta de incidente (POST /v1/incident) em português claro.

A API manda o resumo agregado da janela (sem log cru, IP completo nem pergunta) e o alerta do modelo
fixo. O modelo devolve as mesmas três seções reescritas. Antes de devolver, este serviço confere que
a reescrita não traz número, rede, URL ou comando que não estejam no pedido; reprovada, uma nova
tentativa com o motivo, dentro do prazo. A API confere de novo e, se recusar, usa o modelo fixo.
"""

import json
import re
import time
from collections.abc import Callable, Iterable

from pydantic import ValidationError

from lina_ia.prompt import INCIDENT_FORMAT, incident_messages, new_nonce
from lina_ia.providers import ProviderChain
from lina_ia.schemas import (
    FailureReason,
    IncidentOkResponse,
    IncidentRequest,
    IncidentResponse,
    IncidentSections,
    ProviderAttempt,
    ResponseMeta,
    UnderstandFailedResponse,
)

DEFAULT_MAX_ATTEMPTS = 2

_NUMBER_RE = re.compile(r"\d+(?:[.,]\d+)?")
_IPV4_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}(?:/\d{1,2})?\b")
# As mesmas ferramentas que a API procura (`SHELL_TOOL_RE` em apps/api/src/security/incident.ts).
_COMMAND_RE = re.compile(
    r"\b(?:docker|grep|kubectl|curl|wget|ssh|scp|iptables|ufw|nft|systemctl|journalctl|cat|tail|head"
    r"|awk|sed|psql|python|node|npm|rm|kill|chmod|chown|sudo|nc|nmap)\b",
    re.IGNORECASE,
)
_TEMPLATE_COMMAND_RE = re.compile(r"docker compose[^\n]*?(?=\s\(|$)")


def _numbers(text: str) -> set[float]:
    return {float(match.replace(",", ".")) for match in _NUMBER_RE.findall(text)}


def _template_commands(template: IncidentSections) -> list[str]:
    """Os comandos que já estão no alerta do modelo fixo, do mais longo para o mais curto."""
    found = {
        match.group(0).strip()
        for line in [*template.what, *template.where, *template.now]
        for match in _TEMPLATE_COMMAND_RE.finditer(line)
    }
    return sorted(found, key=len, reverse=True)


def _lines(sections: IncidentSections) -> Iterable[str]:
    return [*sections.what, *sections.where, *sections.now]


def check_rewrite(request: IncidentRequest, rewrite: IncidentSections) -> str | None:
    """O motivo de recusar a reescrita, ou `None` se ela só usa o que está no pedido."""
    summary = request.summary
    networks = {top.ip for top in summary.top}
    commands = _template_commands(request.template)
    events = summary.events.model_dump()
    # Números permitidos: as contagens do resumo e as somas que o modelo fixo usa, mais os números
    # do texto do alerta (códigos HTTP, portas). Data, hora e octetos de rede não contam.
    allowed_numbers = {
        float(value)
        for value in (
            request.window_minutes,
            summary.ips,
            sum(events.values()),
            sum(summary.alerts.model_dump().values()),
            events["bad_request"] + events["rate_limited"],
            *events.values(),
            *summary.alerts.model_dump().values(),
            *(top.events for top in summary.top),
        )
    }
    for template_line in _lines(request.template):
        for fixed in (*commands, *networks, summary.from_, summary.to):
            template_line = template_line.replace(fixed, " ")
        allowed_numbers |= _numbers(template_line)

    for line in _lines(rewrite):
        if re.search(r"https?://", line, re.IGNORECASE):
            return "A reescrita não pode trazer URL."
        rest = line
        for command in commands:
            rest = rest.replace(command, " ")
        if "|" in rest or _COMMAND_RE.search(rest):
            return (
                f"Comando que não está no alerta original: {line!r}. Copie os comandos exatamente "
                "ou deixe-os de fora."
            )
        for match in _IPV4_RE.findall(rest):
            if match not in networks:
                return f"Rede ou IP que não está no resumo: {match}."
        for network in networks:
            rest = rest.replace(network, " ")
        rest = rest.replace(summary.from_, " ").replace(summary.to, " ")
        for number in _numbers(rest):
            if number not in allowed_numbers:
                return f"Número que não está no pedido: {number:g}."
    return None


def parse_rewrite(raw: str | None) -> tuple[IncidentSections | None, str | None]:
    text = (raw or "").strip()
    if not text:
        return None, "Resposta vazia do modelo; era esperado um JSON válido."
    if text.startswith("```") and text.endswith("```"):
        text = text.strip("`").strip()
        if text.lower().startswith("json"):
            text = text[4:].strip()
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        return None, f"JSON inválido na resposta do modelo: {exc.msg}."
    try:
        return IncidentSections.model_validate(payload), None
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(part) for part in first.get("loc", ()))
        return None, f"Esquema JSON fora do contrato: {where}: {first['msg']}."


def run_incident(
    chain: ProviderChain,
    request: IncidentRequest,
    *,
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    clock: Callable[[], float] = time.monotonic,
) -> IncidentResponse:
    """Reescreve o alerta com a cadeia de provedores, no prazo do pedido."""
    started = clock()
    deadline = started + request.deadline_ms / 1000.0
    nonce = new_nonce()
    tried: list[ProviderAttempt] = []
    reason: str | None = None
    failure: FailureReason = "all_providers_failed"
    attempts = 0
    while attempts < max_attempts:
        if clock() >= deadline:
            failure = "timeout"
            break
        result = chain.invoke(
            incident_messages(request, reason, nonce), INCIDENT_FORMAT, deadline, clock=clock
        )
        attempts += 1
        tried.extend(ProviderAttempt(name=a.name, status=a.status) for a in result.tried)
        if result.provider is None:
            failure = result.failure or "all_providers_failed"
            break
        label = result.provider.spec.label
        sections, reason = parse_rewrite(result.text)
        status = "invalid_json"
        if sections is not None:
            reason = check_rewrite(request, sections)
            status = "rejected" if reason is not None else "ok"
        tried.append(ProviderAttempt(name=label, status=status))
        if sections is not None and reason is None:
            if clock() >= deadline:
                failure = "timeout"
                break
            meta = ResponseMeta.model_validate(
                {
                    "provider": result.provider.spec.name,
                    "model": result.provider.spec.model,
                    "latencyMs": int(round((clock() - started) * 1000)),
                    "attempts": attempts,
                    "tried": tried,
                }
            )
            return IncidentOkResponse(
                status="ok",
                what=sections.what,
                where=sections.where,
                now=sections.now,
                meta=meta,
            )
        failure = "invalid_json"
    if failure == "invalid_json" and clock() >= deadline:
        failure = "timeout"
    return UnderstandFailedResponse(status="failed", reason=failure)
