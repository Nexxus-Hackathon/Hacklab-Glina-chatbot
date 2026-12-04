"""O grafo LangGraph do entendimento: buscar, entender, conferir e, se preciso, tentar de novo.

1. `retrieve`: busca híbrida entre os `allowedIds` do pedido; os 8 melhores viram candidatos.
2. `understand`: a cadeia de provedores recebe a pergunta e os candidatos (com o texto de cada item)
   e devolve só JSON.
3. `check`: o JSON precisa seguir o contrato, escolher itens entre os candidatos e tirar cada número
   de um trecho que está na pergunta. Reprovado, uma nova tentativa com o motivo, dentro do prazo.

O modelo nunca escreve texto de resposta: a API confere tudo de novo e monta a resposta.
"""

import json
import logging
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from pydantic import ValidationError

from lina_ia.corpus import Corpus, CorpusItem
from lina_ia.prompt import UNDERSTANDING_FORMAT, new_nonce, understanding_messages
from lina_ia.providers import ProviderChain, TokenUsage
from lina_ia.retrieval import TOP_K, HybridRetriever
from lina_ia.schemas import (
    FailureReason,
    LlmUnderstanding,
    ProviderAttempt,
    ResponseMeta,
    RetrievalItem,
    UnderstandFailedResponse,
    UnderstandOkResponse,
    UnderstandRequest,
    UnderstandResponse,
)
from lina_ia.text import span_in_question

logger = logging.getLogger(__name__)

DEFAULT_MAX_ATTEMPTS = 2
_OPTIONAL_KEYS = ("operands", "evidence")


class GraphState(TypedDict):
    """Estado compartilhado entre os nós do grafo de entendimento."""

    request: UnderstandRequest
    deadline_monotonic: float
    nonce: str
    candidates: list[RetrievalItem]
    candidate_items: list[CorpusItem]
    raw_output: str | None
    parsed: LlmUnderstanding | None
    attempts: int
    max_attempts: int
    retry_reason: str | None
    failure_reason: FailureReason | None
    tried: list[ProviderAttempt]
    provider_name: str | None
    model_name: str | None
    usage: TokenUsage


@dataclass(frozen=True)
class UnderstandOutcome:
    """A resposta do contrato e, ao lado dela, o que só serve ao log e à avaliação (tokens)."""

    response: UnderstandResponse
    usage: TokenUsage
    provider: str | None
    model: str | None
    latency_ms: float
    attempts: int
    tried: list[ProviderAttempt] = field(default_factory=list)


def drop_nulls(payload: object) -> object:
    """Tira os `null` que o esquema estrito obriga (`operands` e `evidence` e os campos deles)."""
    if not isinstance(payload, dict):
        return payload
    out: dict[str, Any] = dict(payload)
    for key in _OPTIONAL_KEYS:
        if key not in out:
            continue
        value = out[key]
        if value is None:
            del out[key]
            continue
        if isinstance(value, dict):
            cleaned = {name: entry for name, entry in value.items() if entry is not None}
            if cleaned:
                out[key] = cleaned
            else:
                del out[key]
    return out


def drop_document_operands(payload: object, question: str, item_texts: Sequence[str]) -> object:
    """Tira o número que o modelo copiou de um item, e não da pergunta, com a evidência dele.

    O prompt pede só números da própria pergunta. Quando o trecho da evidência não está na pergunta
    mas está literalmente num dos candidatos, o número é do documento (o prazo de 30 dias, a taxa
    de US$ 10): sai da resposta, que segue para a conferência sem ele. Sem operando, a API cita o
    item como ele é e não faz conta. Trecho que não está nem na pergunta nem num candidato continua
    reprovando a resposta.
    """
    if not isinstance(payload, dict):
        return payload
    evidence = payload.get("evidence")
    if not isinstance(evidence, dict):
        return payload
    copied = [
        name
        for name, entry in evidence.items()
        if isinstance(entry, dict)
        and isinstance(entry.get("span"), str)
        and entry["span"].strip()
        and not span_in_question(entry["span"], question)
        and any(span_in_question(entry["span"], text) for text in item_texts)
    ]
    if not copied:
        return payload
    out: dict[str, Any] = dict(payload)
    for key in _OPTIONAL_KEYS:
        value = out.get(key)
        if not isinstance(value, dict):
            continue
        kept = {name: entry for name, entry in value.items() if name not in copied}
        if kept:
            out[key] = kept
        else:
            del out[key]
    return out


def parse_json_object(raw: str) -> object:
    """O JSON da resposta. Aceita a resposta inteira entre cercas de markdown, nada além disso."""
    text = raw.strip()
    if text.startswith("```") and text.endswith("```"):
        text = text.strip("`").strip()
        if text.lower().startswith("json"):
            text = text[4:].strip()
    return json.loads(text)


def validate_output(
    raw_output: str | None,
    candidates: list[RetrievalItem],
    question: str,
    item_texts: Sequence[str] = (),
) -> tuple[LlmUnderstanding | None, str, str | None]:
    """Valida o JSON, os ids entre os candidatos e cada número contra o trecho da pergunta.

    `item_texts` são os textos dos candidatos: número copiado de um deles sai antes da conferência
    (`drop_document_operands`).
    """
    text = (raw_output or "").strip()
    if not text:
        return None, "invalid_json", "Resposta vazia do modelo; era esperado um JSON válido."

    try:
        payload = parse_json_object(text)
    except json.JSONDecodeError as exc:
        return None, "invalid_json", f"JSON inválido na resposta do modelo: {exc.msg}."

    try:
        cleaned = drop_document_operands(drop_nulls(payload), question, item_texts)
        parsed = LlmUnderstanding.model_validate(cleaned)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(part) for part in first.get("loc", ()))
        detail = f"{where}: {first['msg']}" if where else first["msg"]
        return None, "invalid_json", f"Esquema JSON fora do contrato: {detail}."

    allowed = {candidate.id for candidate in candidates}
    invalid_ids = [item_id for item_id in parsed.items if item_id not in allowed]
    if invalid_ids:
        return (
            None,
            "invalid_ids",
            f"Itens fora da lista de candidatos permitidos: {', '.join(invalid_ids)}.",
        )

    operands = parsed.operands.model_dump(by_alias=True) if parsed.operands else {}
    evidence = parsed.evidence or {}
    for operand_name, value in operands.items():
        if value is None:
            continue
        entry = evidence.get(operand_name)
        if entry is None:
            return (
                None,
                "invalid_evidence",
                f"Operando {operand_name} sem evidence: cada número precisa do trecho da pergunta "
                "de onde saiu.",
            )
        if not span_in_question(entry.span, question):
            return (
                None,
                "invalid_evidence",
                f"Trecho de evidência '{operand_name}' ({entry.span!r}) não aparece "
                "literalmente na pergunta.",
            )
        if float(entry.value) != float(value):
            return (
                None,
                "invalid_evidence",
                f"evidence.{operand_name}.value ({entry.value}) diferente do operando "
                f"{operand_name} ({value}).",
            )

    return parsed, "ok", None


def build_understanding_graph(
    retriever: HybridRetriever,
    corpus: Corpus,
    chain: ProviderChain,
    *,
    top_k: int = TOP_K,
    clock: Callable[[], float] = time.monotonic,
) -> CompiledStateGraph[GraphState, None, GraphState, GraphState]:
    """Fábrica do grafo (retrieve -> understand -> check), com a busca e a cadeia injetadas."""

    def retrieve(state: GraphState) -> dict[str, object]:
        if clock() >= state["deadline_monotonic"]:
            return {"failure_reason": "timeout"}
        request = state["request"]
        hits = retriever.search(request.question, request.allowed_ids, top_k=top_k)
        if not hits:
            # Sem candidato, o modelo só poderia dizer "não está nos documentos", e a API trocaria a
            # resposta do motor de regras por essa abstenção. Melhor falhar e deixar o motor
            # responder.
            logger.warning("busca sem candidatos entre %d allowedIds", len(request.allowed_ids))
            return {"failure_reason": "all_providers_failed"}
        candidates = [
            RetrievalItem(id=hit.id, bm25=hit.bm25, dense=hit.dense, rrf=hit.rrf) for hit in hits
        ]
        items = [item for hit in hits if (item := corpus.item(hit.id)) is not None]
        return {"candidates": candidates, "candidate_items": items}

    def understand(state: GraphState) -> dict[str, object]:
        if clock() >= state["deadline_monotonic"]:
            return {"failure_reason": "timeout"}
        messages = understanding_messages(
            state["request"], state["candidate_items"], state["retry_reason"], state["nonce"]
        )
        result = chain.invoke(
            messages, UNDERSTANDING_FORMAT, state["deadline_monotonic"], clock=clock
        )
        tried = list(state["tried"])
        tried.extend(ProviderAttempt(name=a.name, status=a.status) for a in result.tried)
        attempt = state["attempts"] + 1
        if result.provider is None or result.text is None:
            return {
                "attempts": attempt,
                "tried": tried,
                "failure_reason": result.failure or "all_providers_failed",
            }
        return {
            "attempts": attempt,
            "raw_output": result.text,
            "tried": tried,
            "provider_name": result.provider.spec.name,
            "model_name": result.provider.spec.model,
            "usage": state["usage"] + result.usage,
        }

    def check(state: GraphState) -> dict[str, object]:
        if state["failure_reason"] is not None:
            return {}
        parsed, check_status, reason = validate_output(
            state["raw_output"],
            state["candidates"],
            state["request"].question,
            [item.text for item in state["candidate_items"]],
        )
        tried = list(state["tried"])
        label = f"{state['provider_name']}:{state['model_name']}"
        tried.append(ProviderAttempt(name=label, status=check_status))
        if parsed is not None:
            if clock() >= state["deadline_monotonic"]:
                return {"tried": tried, "failure_reason": "timeout"}
            return {"parsed": parsed, "retry_reason": None, "tried": tried}
        if state["attempts"] < state["max_attempts"] and clock() < state["deadline_monotonic"]:
            return {"parsed": None, "retry_reason": reason, "tried": tried}
        failure: FailureReason = (
            "timeout" if clock() >= state["deadline_monotonic"] else "invalid_json"
        )
        return {"parsed": None, "retry_reason": reason, "failure_reason": failure, "tried": tried}

    def route_after_retrieve(state: GraphState) -> str:
        return END if state["failure_reason"] is not None else "understand"

    def route_after_check(state: GraphState) -> str:
        if state["parsed"] is not None or state["failure_reason"] is not None:
            return END
        return "understand" if state["attempts"] < state["max_attempts"] else END

    workflow: StateGraph[GraphState, None, GraphState, GraphState] = StateGraph(GraphState)
    workflow.add_node("retrieve", retrieve)
    workflow.add_node("understand", understand)
    workflow.add_node("check", check)
    workflow.add_edge(START, "retrieve")
    workflow.add_conditional_edges(
        "retrieve", route_after_retrieve, {"understand": "understand", END: END}
    )
    workflow.add_edge("understand", "check")
    workflow.add_conditional_edges(
        "check", route_after_check, {"understand": "understand", END: END}
    )
    return workflow.compile()


def run_understanding(
    graph: CompiledStateGraph[GraphState, None, GraphState, GraphState],
    request: UnderstandRequest,
    *,
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    clock: Callable[[], float] = time.monotonic,
) -> UnderstandOutcome:
    """Executa o grafo dentro de `deadlineMs` e converte o estado final no contrato HTTP."""
    started = clock()
    initial_state: GraphState = {
        "request": request,
        "deadline_monotonic": started + request.deadline_ms / 1000.0,
        "nonce": new_nonce(),
        "candidates": [],
        "candidate_items": [],
        "raw_output": None,
        "parsed": None,
        "attempts": 0,
        "max_attempts": max_attempts,
        "retry_reason": request.feedback,
        "failure_reason": None,
        "tried": [],
        "provider_name": None,
        "model_name": None,
        "usage": TokenUsage(),
    }
    final_state = graph.invoke(initial_state)
    latency_ms = max(0.0, (clock() - started) * 1000)
    attempts = final_state.get("attempts", 0)
    usage = final_state.get("usage", TokenUsage())
    provider = final_state.get("provider_name")
    model = final_state.get("model_name")
    tried = list(final_state.get("tried", []))

    def failed(reason: FailureReason) -> UnderstandOutcome:
        return UnderstandOutcome(
            response=UnderstandFailedResponse(status="failed", reason=reason),
            usage=usage,
            provider=provider,
            model=model,
            latency_ms=latency_ms,
            attempts=attempts,
            tried=tried,
        )

    failure_reason = final_state.get("failure_reason")
    if failure_reason is not None:
        return failed(failure_reason)
    parsed = final_state.get("parsed")
    if parsed is None or provider is None or model is None:
        return failed("invalid_json")

    meta = ResponseMeta.model_validate(
        {
            "provider": provider,
            "model": model,
            "latencyMs": int(round(latency_ms)),
            "attempts": max(1, attempts),
            "tried": final_state.get("tried", []),
        }
    )
    payload: dict[str, object] = {
        "status": "ok",
        "action": parsed.action,
        "items": parsed.items,
        "verdict": parsed.verdict,
        "retrieval": final_state.get("candidates", []),
        "meta": meta,
    }
    if parsed.operands is not None:
        payload["operands"] = parsed.operands
    if parsed.evidence is not None:
        payload["evidence"] = parsed.evidence
    return UnderstandOutcome(
        response=UnderstandOkResponse.model_validate(payload),
        usage=usage,
        provider=provider,
        model=model,
        latency_ms=latency_ms,
        attempts=attempts,
        tried=tried,
    )
