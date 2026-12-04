"""Comparativo de modelos no conjunto de desenvolvimento, direto no grafo (sem passar pela API).

Para cada modelo da lista, roda cada pergunta do `data/eval-dev.json` que chegaria à IA (recusas e
lacunas fechadas pela API ficam de fora) e mede:

- JSON válido: a resposta passou no contrato e na conferência deste serviço;
- item certo: algum dos `items` é um item esperado (ou pergunta da FAQ que aponta para ele);
- ação certa: answer, not_covered ou conflict como o gabarito pede (em conflito, também vale
  "answer" com um item do assunto divergente: a API transforma em conflito do mesmo jeito);
- veredito certo: só nas perguntas em que o gabarito diz sim, não ou ainda não;
- latência p50 e p95, tokens de entrada e saída e custo estimado.

As taxas contam só as perguntas em que o modelo respondeu, com o intervalo de Wilson a 95% (a
mesma conta do placar da API), no total e por conjunto. Sem resposta (cota, prazo ou provedor
fora) vai numa coluna à parte. Quando a cota do provedor acaba (orçamento local ou 429), o
comparativo espera ela voltar e repete a pergunta, em vez de contar a falta de cota como erro do
modelo.

Só roda de verdade com as chaves no ambiente (GROQ_API_KEY, CF_ACCOUNT_ID e CF_API_TOKEN,
ANTHROPIC_API_KEY e, para `opencode:<modelo>` no comparativo, OPENCODE_API_KEY). De apps/ia:

    uv run python scripts/bakeoff.py --models "groq:openai/gpt-oss-20b,groq:qwen/qwen3-32b"
    uv run python scripts/bakeoff.py --models "opencode:kimi-k3,opencode:claude-haiku-5-5"
    uv run python scripts/bakeoff.py --prices precos.json --out /tmp/comparativo

Preços (US$ por milhão de tokens) por arquivo JSON (`--prices`) ou pela variável `IA_PRICES`:
{"groq:openai/gpt-oss-20b": {"input": 0.1, "output": 0.5}}. Modelo sem preço sai com custo "—".

Modelos com raciocínio podem precisar de mais tempo e de mais tokens de saída que o serviço usa
(6 s e 1024): `--client-timeout-s` e `--max-output-tokens` mudam os dois só no comparativo, junto
com `--deadline-ms`. Pergunta sem resposta leva no JSON o motivo de cada falha do provedor (classe
do erro e status HTTP, nunca a mensagem), ou `finish_reason=length` quando o teto de tokens cortou
a resposta.

O cabeçalho do relatório (e o `config` do JSON) traz o que muda o resultado: a versão inteira da
base, o top-k e o embedder da busca, os prazos, o teto de tokens, a temperatura de cada modelo, um
hash curto do prompt de sistema, a data e a configuração informada em `--label`.

A saída (Markdown e JSON) vai para fora do repositório: por padrão, a pasta temporária do sistema.
"""

import argparse
import hashlib
import json
import math
import os
import sys
import tempfile
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from functools import partial
from pathlib import Path
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.runnables import Runnable, RunnableLambda

from lina_ia.corpus import Corpus, load_corpus
from lina_ia.evaluation import EVAL_SETS, EvalCase, EvalDev, allowed_ids, load_eval_dev, percentile
from lina_ia.graph import build_understanding_graph, run_understanding
from lina_ia.prompt import UNDERSTANDING_SYSTEM
from lina_ia.providers import (
    CLIENT_TIMEOUT_S,
    MAX_OUTPUT_TOKENS,
    OutputFormat,
    Provider,
    ProviderChain,
    ProviderSpec,
    build_provider,
    http_status,
    parse_provider_chain,
    provider_chain_from_env,
)
from lina_ia.retrieval import TOP_K, HybridRetriever, load_embedder
from lina_ia.schemas import ProviderAttempt, UnderstandOkResponse, UnderstandRequest

# Preço publicado pela Anthropic para o Claude Haiku 5.5 (prompts de até 100 mil tokens).
DEFAULT_PRICES: dict[str, tuple[float, float]] = {"anthropic:claude-haiku-5-5": (0.10, 0.50)}
DEFAULT_DEADLINE_MS = 5000
# ~28 pedidos por minuto: abaixo dos 30 RPM do plano gratuito da Groq.
DEFAULT_DELAY_MS = 2150
# Sem cota: quantas vezes esperar e repetir a mesma pergunta, e a espera mais longa aceita (acima
# disso, a cota do dia acabou e a pergunta fica sem resposta).
MAX_QUOTA_WAITS = 6
MAX_QUOTA_WAIT_S = 120.0
# Espera depois de um 429 do provedor, quando o orçamento local ainda tinha folga.
RATE_LIMITED_WAIT_S = 10.0
# Tokens de uma chamada típica (prompt com 8 candidatos e a resposta), para calcular a espera.
TYPICAL_CALL_TOKENS = 2500
# O mesmo z do placar da API (`WILSON_Z_95` em packages/contract/src/gabarito.ts).
WILSON_Z_95 = 1.959963984540054


@dataclass(frozen=True)
class Price:
    input: float
    output: float


@dataclass
class CaseResult:
    """O resultado de uma pergunta num modelo."""

    id: str
    set: str
    status: str
    reason: str | None
    action: str | None
    items: list[str]
    verdict: str | None
    expected_action: str | None
    expected_items: list[str]
    expected_verdict: str | None
    # Algum provedor respondeu (resposta aceita ou JSON recusado). Falso em cota, prazo ou falha.
    answered: bool
    json_valid: bool | None
    item_hit: bool | None
    action_ok: bool | None
    verdict_ok: bool | None
    latency_ms: float
    input_tokens: int
    output_tokens: int
    tried: list[dict[str, str]] = field(default_factory=list)
    # Só em pergunta que falhou: cada erro do provedor (classe e status HTTP) ou resposta cortada.
    provider_errors: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class Rate:
    hits: int
    total: int

    @property
    def value(self) -> float | None:
        return self.hits / self.total if self.total else None

    @property
    def wilson(self) -> tuple[float, float] | None:
        """Intervalo de Wilson a 95%, igual ao `wilsonInterval` da API; `None` sem perguntas."""
        if self.total <= 0:
            return None
        n, hits = self.total, min(max(self.hits, 0), self.total)
        p = hits / n
        z2 = WILSON_Z_95 * WILSON_Z_95
        denom = 1 + z2 / n
        center = (p + z2 / (2 * n)) / denom
        margin = (WILSON_Z_95 / denom) * math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))
        low = 0.0 if hits == 0 else max(0.0, center - margin)
        high = 1.0 if hits == n else min(1.0, center + margin)
        return low, high


@dataclass
class SetSummary:
    """As taxas de um modelo num conjunto só."""

    set: str
    cases: int
    answered: int
    unanswered: dict[str, int]
    json_valid: Rate
    item_hit: Rate
    action_ok: Rate
    verdict_ok: Rate


@dataclass(frozen=True)
class RunConfig:
    """O que muda o resultado do comparativo, para comparar uma rodada com outra."""

    date: str
    label: str | None
    base_version: str
    top_k: int
    embedder: str
    deadline_ms: int
    client_timeout_s: float
    max_output_tokens: int
    prompt_sha256: str
    temperatures: dict[str, str]
    sets: list[str]
    cases: int


@dataclass
class ModelSummary:
    model: str
    cases: int
    answered: int
    # Perguntas sem resposta, por motivo (quota, timeout, all_providers_failed).
    unanswered: dict[str, int]
    json_valid: Rate
    item_hit: Rate
    action_ok: Rate
    verdict_ok: Rate
    p50_ms: float
    p95_ms: float
    input_tokens: int
    output_tokens: int
    cost_usd: float | None
    # Erros do provedor nas perguntas que falharam, por tipo ("BadRequestError HTTP 400": 3).
    provider_errors: dict[str, int] = field(default_factory=dict)


class ProviderErrorLog:
    """Guarda, por pergunta, por que o provedor falhou: a classe do erro e o status HTTP.

    A cadeia só devolve um status curto por tentativa (`http_400`, `error`), e a pergunta sai como
    `all_providers_failed`, o que esconde erro de configuração (cabeçalho faltando, modelo errado).
    `wrap` embrulha a chamada do provedor e anota o erro antes de repassá-lo; a mensagem do erro
    nunca é guardada. Resposta cortada pelo teto de tokens (`finish_reason=length`) também entra.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._case: str | None = None
        self._entries: list[tuple[str | None, dict[str, Any]]] = []

    def start(self, case_id: str) -> None:
        with self._lock:
            self._case = case_id
            self._entries = [entry for entry in self._entries if entry[0] == case_id]

    def take(self, case_id: str) -> list[dict[str, Any]]:
        with self._lock:
            mine = [entry for tag, entry in self._entries if tag == case_id]
            self._entries = [e for e in self._entries if e[0] != case_id]
            return mine

    def _add(self, tag: str | None, entry: dict[str, Any]) -> None:
        with self._lock:
            self._entries.append((tag, entry))

    def wrap(self, provider: Provider) -> Provider:
        """O mesmo provedor (modelo, orçamento e formato), com os erros anotados."""
        label = provider.spec.label

        def bind(chat: BaseChatModel, fmt: OutputFormat) -> Runnable[Any, Any]:
            inner = provider.runnable(fmt)
            # A chamada pode terminar depois do prazo, já na pergunta seguinte: o erro fica com a
            # pergunta em que ela começou.
            with self._lock:
                tag = self._case

            def call(messages: Any) -> Any:
                try:
                    message = inner.invoke(messages)
                except Exception as exc:
                    entry = {"provider": label, "error": type(exc).__name__}
                    self._add(tag, {**entry, "http_status": http_status(exc)})
                    raise
                metadata = getattr(message, "response_metadata", None) or {}
                if metadata.get("finish_reason") == "length":
                    entry = {"provider": label, "error": "finish_reason=length"}
                    self._add(tag, {**entry, "http_status": None})
                return message

            return RunnableLambda(call)

        return Provider(provider.spec, provider.chat_model, budget=provider.budget, binder=bind)


def load_prices(path: Path | None, env: Mapping[str, str]) -> dict[str, Price]:
    """A tabela de preços: a padrão, por cima a de `IA_PRICES` e por cima a do arquivo."""
    prices = {label: Price(*values) for label, values in DEFAULT_PRICES.items()}
    sources = [env.get("IA_PRICES", "").strip()]
    if path is not None:
        sources.append(path.read_text(encoding="utf-8"))
    for raw in sources:
        if not raw:
            continue
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("a tabela de preços deve ser um objeto JSON")
        for label, value in data.items():
            prices[label] = Price(float(value["input"]), float(value["output"]))
    return prices


def selected_cases(
    evaluation: EvalDev, sets: Sequence[str] | None = None, limit: int | None = None
) -> list[EvalCase]:
    """As perguntas que chegariam à IA (sem recusas nem lacunas fechadas pela API)."""
    wanted = set(sets or EVAL_SETS)
    cases = [
        case
        for case in evaluation.cases
        if case.set in wanted and case.expected.action is not None and not case.expected.closed
    ]
    return cases[:limit] if limit else cases


def score_case(
    case: EvalCase,
    corpus: Corpus,
    response: object,
    latency_ms: float,
    input_tokens: int,
    output_tokens: int,
    tried: Sequence[ProviderAttempt] = (),
) -> CaseResult:
    expected = case.expected
    relevant = expected.relevant(allowed_ids(corpus, case))
    ok = isinstance(response, UnderstandOkResponse)
    reason = None if ok else getattr(response, "reason", None)
    # Só conta para as taxas quando um modelo respondeu: JSON recusado é erro do modelo; cota, prazo
    # e provedor fora não são.
    answered = ok or reason == "invalid_json"
    items = list(response.items) if ok else []
    action = response.action if ok else None
    verdict = response.verdict if ok else None

    action_ok: bool | None = None
    if answered and expected.action is not None:
        action_ok = action == expected.action
        if expected.action == "conflict" and action == "answer" and items:
            action_ok = items[0] in relevant
    item_hit = bool(set(items) & set(relevant)) if answered and relevant else None
    verdict_ok = verdict == expected.verdict if answered and expected.verdict is not None else None
    return CaseResult(
        id=case.id,
        set=case.set,
        status="ok" if ok else "failed",
        reason=reason,
        action=action,
        items=items,
        verdict=verdict,
        expected_action=expected.action,
        expected_items=relevant,
        expected_verdict=expected.verdict,
        answered=answered,
        json_valid=ok if answered else None,
        item_hit=item_hit,
        action_ok=action_ok,
        verdict_ok=verdict_ok,
        latency_ms=latency_ms,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        tried=[{"name": t.name, "status": t.status} for t in tried],
    )


def quota_wait(chain: ProviderChain, tried: Sequence[ProviderAttempt]) -> float:
    """Quanto esperar antes de repetir uma pergunta que ficou sem cota."""
    statuses = {attempt.status for attempt in tried}
    wait = max(
        (provider.budget.wait_time(TYPICAL_CALL_TOKENS) for provider in chain.providers),
        default=0.0,
    )
    if "rate_limited" in statuses:
        wait = max(wait, RATE_LIMITED_WAIT_S)
    return max(wait, 1.0)


def run_model(
    chain: ProviderChain,
    corpus: Corpus,
    retriever: HybridRetriever,
    cases: Sequence[EvalCase],
    *,
    deadline_ms: int = DEFAULT_DEADLINE_MS,
    delay_s: float = 0.0,
    sleep: Callable[[float], None] = time.sleep,
    errors: ProviderErrorLog | None = None,
) -> list[CaseResult]:
    """Roda as perguntas num modelo (uma cadeia de um provedor só), uma por vez."""
    graph = build_understanding_graph(retriever, corpus, chain)
    results: list[CaseResult] = []
    for index, case in enumerate(cases):
        if index and delay_s > 0:
            sleep(delay_s)
        case_key = f"{case.set}-{case.id}"
        if errors is not None:
            errors.start(case_key)
        request = UnderstandRequest.model_validate(
            {
                "requestId": f"bakeoff-{case_key}",
                "question": case.question,
                "referenceDate": case.reference_date,
                "baseVersion": corpus.base_version,
                "allowedIds": allowed_ids(corpus, case),
                "deadlineMs": deadline_ms,
                "attempt": 1,
            }
        )
        outcome = run_understanding(graph, request)
        for _ in range(MAX_QUOTA_WAITS):
            if getattr(outcome.response, "reason", None) != "quota":
                break
            wait = quota_wait(chain, outcome.tried)
            if wait > MAX_QUOTA_WAIT_S:
                break
            print(f"  {case.id}: sem cota, esperando {wait:.0f} s", file=sys.stderr)
            sleep(wait)
            outcome = run_understanding(graph, request)
        result = score_case(
            case,
            corpus,
            outcome.response,
            outcome.latency_ms,
            outcome.usage.input,
            outcome.usage.output,
            outcome.tried,
        )
        if errors is not None:
            found = errors.take(case_key)
            # Pergunta que deu certo não leva erro: a Groq, por exemplo, recusa o JSON fora do
            # esquema com 400 e a resposta segue para a conferência.
            if result.status != "ok":
                result.provider_errors = found
        results.append(result)
    return results


def _rate(values: Sequence[bool | None]) -> Rate:
    counted = [v for v in values if v is not None]
    return Rate(hits=sum(1 for v in counted if v), total=len(counted))


def _unanswered(results: Sequence[CaseResult]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for r in results:
        if not r.answered:
            key = r.reason or "failed"
            counts[key] = counts.get(key, 0) + 1
    return counts


def summarize_sets(results: Sequence[CaseResult]) -> list[SetSummary]:
    """As taxas por conjunto, na ordem em que os conjuntos aparecem nos resultados."""
    names = list(dict.fromkeys(r.set for r in results))
    summaries: list[SetSummary] = []
    for name in names:
        rows = [r for r in results if r.set == name]
        summaries.append(
            SetSummary(
                set=name,
                cases=len(rows),
                answered=sum(1 for r in rows if r.answered),
                unanswered=_unanswered(rows),
                json_valid=_rate([r.json_valid for r in rows]),
                item_hit=_rate([r.item_hit for r in rows]),
                action_ok=_rate([r.action_ok for r in rows]),
                verdict_ok=_rate([r.verdict_ok for r in rows]),
            )
        )
    return summaries


def summarize(model: str, results: Sequence[CaseResult], price: Price | None) -> ModelSummary:
    latencies = [r.latency_ms for r in results]
    input_tokens = sum(r.input_tokens for r in results)
    output_tokens = sum(r.output_tokens for r in results)
    cost = (
        (input_tokens * price.input + output_tokens * price.output) / 1_000_000
        if price is not None
        else None
    )
    unanswered = _unanswered(results)
    provider_errors: dict[str, int] = {}
    for r in results:
        for error in r.provider_errors:
            status = error.get("http_status")
            key = error["error"] + (f" HTTP {status}" if status is not None else "")
            provider_errors[key] = provider_errors.get(key, 0) + 1
    return ModelSummary(
        model=model,
        cases=len(results),
        answered=sum(1 for r in results if r.answered),
        unanswered=unanswered,
        json_valid=_rate([r.json_valid for r in results]),
        item_hit=_rate([r.item_hit for r in results]),
        action_ok=_rate([r.action_ok for r in results]),
        verdict_ok=_rate([r.verdict_ok for r in results]),
        p50_ms=percentile(latencies, 0.5),
        p95_ms=percentile(latencies, 0.95),
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_usd=cost,
        provider_errors=provider_errors,
    )


def _cell(rate: Rate) -> str:
    value, interval = rate.value, rate.wilson
    if value is None or interval is None:
        return "—"
    low, high = interval
    return f"{value * 100:.0f}% ({rate.hits}/{rate.total}) [{low * 100:.1f}%–{high * 100:.1f}%]"


def _missing(unanswered: Mapping[str, int]) -> str:
    return ", ".join(f"{n} {why}" for why, n in sorted(unanswered.items())) or "0"


def temperature_of(provider: Provider) -> str:
    """A temperatura que o cliente manda, ou "padrão" quando fica a do modelo."""
    value = getattr(provider.chat_model, "temperature", None)
    if not isinstance(value, int | float):
        return "padrão"
    # A langchain-groq troca 0 por 1e-8.
    return f"{round(float(value), 2):g}"


def prompt_sha256() -> str:
    """Hash curto do prompt de sistema do entendimento: muda quando o prompt muda."""
    return hashlib.sha256(UNDERSTANDING_SYSTEM.encode("utf-8")).hexdigest()[:12]


def header_of(config: RunConfig) -> str:
    """O cabeçalho do relatório, em Markdown."""
    temperatures = ", ".join(f"{m}: {t}" for m, t in config.temperatures.items()) or "—"
    lines = ["# Comparativo de modelos", ""]
    if config.label:
        lines.append(f"- Configuração: {config.label}")
    lines += [
        f"- Data: {config.date}",
        f"- Perguntas: {config.cases}, as que chegam à IA ({', '.join(config.sets)})",
        f"- Base: `{config.base_version}`",
        f"- Busca: top-{config.top_k}, {config.embedder}",
        f"- Prazo por pergunta: {config.deadline_ms} ms; "
        f"cliente HTTP: {config.client_timeout_s:g} s; "
        f"teto de saída: {config.max_output_tokens} tokens",
        f"- Temperatura: {temperatures}",
        f"- Prompt de sistema: sha256 `{config.prompt_sha256}`",
    ]
    return "\n".join(lines)


def to_markdown(
    summaries: Sequence[ModelSummary],
    header: str,
    by_set: Mapping[str, Sequence[SetSummary]] | None = None,
) -> str:
    lines = [
        header,
        "",
        "| Modelo | Perguntas | Sem resposta | JSON válido | Item certo | Ação certa "
        "| Veredito certo | p50 | p95 | Tokens (entrada/saída) | Custo estimado |",
        "|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for s in summaries:
        cost = "—" if s.cost_usd is None else f"US$ {s.cost_usd:.4f}"
        missing = _missing(s.unanswered)
        lines.append(
            f"| {s.model} | {s.cases} | {missing} | {_cell(s.json_valid)} | {_cell(s.item_hit)} | "
            f"{_cell(s.action_ok)} | {_cell(s.verdict_ok)} | "
            f"{s.p50_ms:.0f} ms | {s.p95_ms:.0f} ms | "
            f"{s.input_tokens}/{s.output_tokens} | {cost} |"
        )
    if by_set:
        lines += [
            "",
            "Por conjunto:",
            "",
            "| Modelo | Conjunto | Perguntas | Sem resposta | JSON válido | Item certo "
            "| Ação certa | Veredito certo |",
            "|---|---|---:|---|---:|---:|---:|---:|",
        ]
        for model, rows in by_set.items():
            for row in rows:
                lines.append(
                    f"| {model} | {row.set} | {row.cases} | {_missing(row.unanswered)} | "
                    f"{_cell(row.json_valid)} | {_cell(row.item_hit)} | "
                    f"{_cell(row.action_ok)} | {_cell(row.verdict_ok)} |"
                )
    failing = [s for s in summaries if s.provider_errors]
    if failing:
        lines += ["", "Erros do provedor nas perguntas que falharam:", ""]
        for s in failing:
            listed = ", ".join(f"{n}× {why}" for why, n in sorted(s.provider_errors.items()))
            lines.append(f"- {s.model}: {listed}")
    return "\n".join(lines) + "\n"


def _rates(summary: ModelSummary | SetSummary) -> dict[str, Any]:
    return {
        **asdict(summary),
        **{
            name: {**asdict(rate), "wilson": rate.wilson}
            for name, rate in (
                ("json_valid", summary.json_valid),
                ("item_hit", summary.item_hit),
                ("action_ok", summary.action_ok),
                ("verdict_ok", summary.verdict_ok),
            )
        },
    }


def write_report(
    out: Path,
    summaries: Sequence[ModelSummary],
    results: Mapping[str, Sequence[CaseResult]],
    config: RunConfig,
) -> tuple[Path, Path]:
    out.mkdir(parents=True, exist_ok=True)
    markdown = out / "comparativo.md"
    raw = out / "comparativo.json"
    header = header_of(config)
    by_set = {model: summarize_sets(rows) for model, rows in results.items()}
    markdown.write_text(to_markdown(summaries, header, by_set), encoding="utf-8")
    payload = {
        "config": asdict(config),
        "header": header,
        "summaries": [_rates(s) for s in summaries],
        "by_set": {model: [_rates(row) for row in rows] for model, rows in by_set.items()},
        "results": {model: [asdict(r) for r in rows] for model, rows in results.items()},
    }
    raw.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return markdown, raw


def default_out_dir() -> Path:
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    return Path(tempfile.gettempdir()) / "glina-comparativo" / stamp


def main(
    argv: Sequence[str] | None = None,
    env: Mapping[str, str] | None = None,
    provider_factory: Callable[[ProviderSpec, Mapping[str, str]], Provider] | None = None,
) -> int:
    source = os.environ if env is None else env
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--models",
        help=(
            "lista como IA_PROVIDERS, aceitando também opencode:<modelo> com OPENCODE_API_KEY "
            "(padrão: IA_PROVIDERS ou a cadeia padrão)"
        ),
    )
    parser.add_argument("--sets", help=f"conjuntos separados por vírgula ({', '.join(EVAL_SETS)})")
    parser.add_argument("--limit", type=int, help="no máximo N perguntas (para um teste rápido)")
    parser.add_argument("--prices", type=Path, help="arquivo JSON com os preços por modelo")
    parser.add_argument("--out", type=Path, help="pasta da saída (padrão: pasta temporária)")
    parser.add_argument("--deadline-ms", type=int, default=DEFAULT_DEADLINE_MS)
    parser.add_argument("--delay-ms", type=int, default=DEFAULT_DELAY_MS)
    parser.add_argument(
        "--client-timeout-s",
        type=float,
        default=CLIENT_TIMEOUT_S,
        help=f"tempo máximo de uma chamada no cliente HTTP (padrão do serviço: {CLIENT_TIMEOUT_S})",
    )
    parser.add_argument(
        "--max-output-tokens",
        type=int,
        default=MAX_OUTPUT_TOKENS,
        help=f"teto de tokens de saída por chamada (padrão do serviço: {MAX_OUTPUT_TOKENS})",
    )
    parser.add_argument(
        "--label", help="a configuração medida, em palavras (vai no cabeçalho e no JSON)"
    )
    args = parser.parse_args(argv)
    if args.client_timeout_s <= 0 or args.max_output_tokens <= 0:
        parser.error("--client-timeout-s e --max-output-tokens precisam ser maiores que zero")
    factory = provider_factory or partial(
        build_provider,
        client_timeout_s=args.client_timeout_s,
        max_output_tokens=args.max_output_tokens,
    )

    specs = (
        parse_provider_chain(args.models, evaluation=True)
        if args.models
        else provider_chain_from_env(source)
    )
    if not specs:
        print(
            "Nenhum modelo: passe --models ou configure IA_PROVIDERS e as chaves.", file=sys.stderr
        )
        return 2
    prices = load_prices(args.prices, source)
    corpus = load_corpus()
    evaluation = load_eval_dev()
    sets = [s.strip() for s in args.sets.split(",")] if args.sets else None
    cases = selected_cases(evaluation, sets, args.limit)
    embedder, why = load_embedder(source)
    retriever = HybridRetriever(corpus, embedder)

    summaries: list[ModelSummary] = []
    all_results: dict[str, list[CaseResult]] = {}
    temperatures: dict[str, str] = {}
    for spec in specs:
        errors = ProviderErrorLog()
        provider = errors.wrap(factory(spec, source))
        temperatures[spec.label] = temperature_of(provider)
        print(f"{spec.label}: {len(cases)} perguntas...", file=sys.stderr)
        rows = run_model(
            ProviderChain([provider]),
            corpus,
            retriever,
            cases,
            deadline_ms=args.deadline_ms,
            delay_s=args.delay_ms / 1000,
            errors=errors,
        )
        all_results[spec.label] = rows
        summaries.append(summarize(spec.label, rows, prices.get(spec.label)))

    config = RunConfig(
        date=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        label=args.label.strip() if args.label and args.label.strip() else None,
        base_version=corpus.base_version,
        top_k=TOP_K,
        embedder=why,
        deadline_ms=args.deadline_ms,
        client_timeout_s=args.client_timeout_s,
        max_output_tokens=args.max_output_tokens,
        prompt_sha256=prompt_sha256(),
        temperatures=temperatures,
        sets=list(dict.fromkeys(case.set for case in cases)),
        cases=len(cases),
    )
    markdown, raw = write_report(args.out or default_out_dir(), summaries, all_results, config)
    print(markdown.read_text(encoding="utf-8"))
    print(f"Gravado em {markdown} e {raw}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
