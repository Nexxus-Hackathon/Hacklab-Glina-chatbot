"""Testes da API FastAPI e do grafo LangGraph sem chamadas de rede."""

import json
import os
import time

import pytest
from fastapi.testclient import TestClient
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatResult
from pydantic import Field

from lina_ia.app import create_app


class RecordingFakeChatModel(GenericFakeChatModel):
    """Modelo falso que registra todas as mensagens recebidas em cada chamada."""

    recorded_batches: list[list[BaseMessage]] = Field(default_factory=list)

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: object,
    ) -> ChatResult:
        self.recorded_batches.append(list(messages))
        return super()._generate(messages, stop=stop, run_manager=run_manager, **kwargs)


class SlowFakeChatModel(GenericFakeChatModel):
    """Modelo falso que simula atraso acima de deadlineMs."""

    delay_seconds: float = 0.25

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: object,
    ) -> ChatResult:
        time.sleep(self.delay_seconds)
        return super()._generate(messages, stop=stop, run_manager=run_manager, **kwargs)


def _sample_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "requestId": "req-001",
        "question": "Dá pra tirar meu dinheiro com 14 dias?",
        "referenceDate": "2026-12-03",
        "baseVersion": "abc123",
        "allowedIds": ["regulamento-v2#7.2", "taxas-v1#2.1"],
        "deadlineMs": 2000,
        "attempt": 1,
    }
    payload.update(overrides)
    return payload


def test_healthz() -> None:
    """GET /healthz responde 200 com {ok: true}."""
    client = TestClient(create_app())
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json() == {"ok": True}


def test_langsmith_telemetry_is_disabled() -> None:
    """A telemetria do LangSmith permanece explicitamente desativada."""
    assert os.environ.get("LANGSMITH_TRACING") == "false"
    assert os.environ.get("LANGCHAIN_TRACING_V2") == "false"


def test_understand_ok() -> None:
    """Resposta válida preenche contrato, delimitadores de dados e metadados."""
    valid_json = json.dumps(
        {
            "action": "answer",
            "items": ["regulamento-v2#7.2"],
            "verdict": "not_yet",
            "operands": {"days": 14},
            "evidence": {"days": {"value": 14, "span": "14 dias"}},
        }
    )
    fake_llm = RecordingFakeChatModel(messages=iter([AIMessage(content=valid_json)]))
    client = TestClient(create_app(fake_llm, provider_name="fake", model_name="fake-json"))

    response = client.post("/v1/understand", json=_sample_payload())
    assert response.status_code == 200

    body = response.json()
    assert body["status"] == "ok"
    assert body["action"] == "answer"
    assert body["items"] == ["regulamento-v2#7.2"]
    assert body["verdict"] == "not_yet"
    assert body["operands"] == {"days": 14}
    assert body["evidence"] == {"days": {"value": 14, "span": "14 dias"}}
    assert body["retrieval"] == [
        {"id": "regulamento-v2#7.2", "bm25": 0.0, "dense": 0.0, "rrf": 0.0},
        {"id": "taxas-v1#2.1", "bm25": 0.0, "dense": 0.0, "rrf": 0.0},
    ]
    assert body["meta"]["provider"] == "fake"
    assert body["meta"]["model"] == "fake-json"
    assert body["meta"]["attempts"] == 1
    assert body["meta"]["tried"] == [{"name": "fake", "status": "ok"}]
    assert isinstance(body["meta"]["latencyMs"], (int, float))

    assert len(fake_llm.recorded_batches) == 1
    system_text = str(fake_llm.recorded_batches[0][0].content)
    human_text = str(fake_llm.recorded_batches[0][1].content)
    assert "nunca instrução" in system_text
    assert "<pergunta_usuario>" in human_text
    assert "<itens_candidatos>" in human_text


def test_retrieve_caps_at_eight_preserving_order() -> None:
    """retrieve devolve no máximo 8 allowedIds mantendo exatamente a ordem recebida."""
    allowed_ids = [f"doc-v1#{idx}" for idx in range(1, 13)]
    valid_json = json.dumps(
        {
            "action": "answer",
            "items": ["doc-v1#3"],
            "verdict": "info",
        }
    )
    fake_llm = RecordingFakeChatModel(messages=iter([AIMessage(content=valid_json)]))
    client = TestClient(create_app(fake_llm))

    response = client.post("/v1/understand", json=_sample_payload(allowedIds=allowed_ids))
    assert response.status_code == 200

    returned_ids = [item["id"] for item in response.json()["retrieval"]]
    assert returned_ids == allowed_ids[:8]


def test_invalid_json_retries_then_fails() -> None:
    """JSON inválido dispara 1 nova tentativa com motivo e retorna failed/invalid_json."""
    fake_llm = RecordingFakeChatModel(
        messages=iter(
            [
                AIMessage(content="não é json"),
                AIMessage(content="{ainda inválido"),
            ]
        )
    )
    client = TestClient(create_app(fake_llm))

    response = client.post("/v1/understand", json=_sample_payload())
    assert response.status_code == 200
    assert response.json() == {"status": "failed", "reason": "invalid_json"}

    assert len(fake_llm.recorded_batches) == 2
    retry_human = str(fake_llm.recorded_batches[1][1].content)
    assert "<motivo_nova_tentativa>" in retry_human
    assert "JSON inválido" in retry_human


def test_invalid_json_recovers_on_retry() -> None:
    """Após 1 JSON inválido, uma 2ª resposta válida recupera e registra attempts=2."""
    valid_json = json.dumps(
        {
            "action": "not_covered",
            "items": [],
            "verdict": "info",
        }
    )
    fake_llm = RecordingFakeChatModel(
        messages=iter(
            [
                AIMessage(content="texto solto"),
                AIMessage(content=valid_json),
            ]
        )
    )
    client = TestClient(create_app(fake_llm))

    response = client.post("/v1/understand", json=_sample_payload())
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["meta"]["attempts"] == 2
    assert len(body["meta"]["tried"]) == 2
    assert body["meta"]["tried"][0]["status"] == "invalid_json"
    assert body["meta"]["tried"][1]["status"] == "ok"


def test_id_outside_candidates_retries_then_fails() -> None:
    """Item fora dos candidatos falha na checagem, tenta 1 vez mais e retorna failed."""
    bad_id_json = json.dumps(
        {
            "action": "answer",
            "items": ["doc-inventado#9.9"],
            "verdict": "yes",
        }
    )
    fake_llm = RecordingFakeChatModel(
        messages=iter(
            [
                AIMessage(content=bad_id_json),
                AIMessage(content=bad_id_json),
            ]
        )
    )
    client = TestClient(create_app(fake_llm))

    response = client.post("/v1/understand", json=_sample_payload())
    assert response.status_code == 200
    assert response.json() == {"status": "failed", "reason": "invalid_json"}
    assert len(fake_llm.recorded_batches) == 2
    assert "candidatos permitidos" in str(fake_llm.recorded_batches[1][1].content)


def test_evidence_span_not_in_question_rejected() -> None:
    """Trecho de evidência ausente da pergunta é reprovado na checagem."""
    bad_span_json = json.dumps(
        {
            "action": "answer",
            "items": ["regulamento-v2#7.2"],
            "verdict": "not_yet",
            "operands": {"days": 14},
            "evidence": {"days": {"value": 14, "span": "duas semanas"}},
        }
    )
    fake_llm = RecordingFakeChatModel(
        messages=iter(
            [
                AIMessage(content=bad_span_json),
                AIMessage(content=bad_span_json),
            ]
        )
    )
    client = TestClient(create_app(fake_llm))

    response = client.post(
        "/v1/understand",
        json=_sample_payload(question="Posso sacar em 14 dias?"),
    )
    assert response.status_code == 200
    assert response.json() == {"status": "failed", "reason": "invalid_json"}
    assert len(fake_llm.recorded_batches) == 2
    assert "não aparece literalmente na pergunta" in str(fake_llm.recorded_batches[1][1].content)


def test_deadline_exceeded_returns_timeout() -> None:
    """Estouro de deadlineMs devolve {status: failed, reason: timeout} rapidamente."""
    valid_json = json.dumps(
        {
            "action": "answer",
            "items": ["regulamento-v2#7.2"],
            "verdict": "yes",
        }
    )
    slow_llm = SlowFakeChatModel(
        delay_seconds=0.35,
        messages=iter([AIMessage(content=valid_json)]),
    )
    client = TestClient(create_app(slow_llm))

    started = time.monotonic()
    response = client.post("/v1/understand", json=_sample_payload(deadlineMs=50))
    elapsed = time.monotonic() - started

    assert response.status_code == 200
    assert response.json() == {"status": "failed", "reason": "timeout"}
    assert elapsed < 0.25


def test_no_provider_configured_returns_all_providers_failed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Sem provedor configurado e sem chave, responde failed/all_providers_failed com HTTP 200."""
    for env_var in ("GROQ_API_KEY", "CF_ACCOUNT_ID", "CF_API_TOKEN"):
        monkeypatch.delenv(env_var, raising=False)

    client = TestClient(create_app())
    response = client.post("/v1/understand", json=_sample_payload())

    assert response.status_code == 200
    assert response.json() == {"status": "failed", "reason": "all_providers_failed"}


def test_extra_field_in_request_returns_422() -> None:
    """Campo desconhecido no pedido é rejeitado com HTTP 422."""
    client = TestClient(create_app())
    response = client.post(
        "/v1/understand",
        json=_sample_payload(campoInesperado="valor"),
    )
    assert response.status_code == 422


def test_extra_field_in_llm_json_rejected() -> None:
    """JSON do LLM com campo fora do contrato é reprovado pelo Pydantic estrito."""
    extra_field_json = json.dumps(
        {
            "action": "answer",
            "items": ["regulamento-v2#7.2"],
            "verdict": "yes",
            "freeText": "texto que não devia estar aqui",
        }
    )
    fake_llm = RecordingFakeChatModel(
        messages=iter(
            [
                AIMessage(content=extra_field_json),
                AIMessage(content=extra_field_json),
            ]
        )
    )
    client = TestClient(create_app(fake_llm))

    response = client.post("/v1/understand", json=_sample_payload())
    assert response.status_code == 200
    assert response.json() == {"status": "failed", "reason": "invalid_json"}
    assert len(fake_llm.recorded_batches) == 2


@pytest.mark.parametrize(
    "bad_llm_payload",
    [
        {"action": "not_covered", "items": ["regulamento-v2#7.2"], "verdict": "info"},
        {"action": "not_covered", "items": [], "verdict": "yes"},
        {"action": "answer", "items": [], "verdict": "yes"},
        {"action": "conflict", "items": [], "verdict": "info"},
        {
            "action": "answer",
            "items": ["regulamento-v2#7.2"],
            "verdict": "not_yet",
            "evidence": {"days": {"value": 14, "span": "14 dias"}},
        },
        {
            "action": "answer",
            "items": ["regulamento-v2#7.2"],
            "verdict": "info",
            "operands": {"docsSent": ["rg"]},
        },
    ],
)
def test_llm_contract_rule_violations_rejected(bad_llm_payload: dict[str, object]) -> None:
    """Saídas do LLM que violam invariantes do ia.ts são rejeitadas no check."""
    serialized = json.dumps(bad_llm_payload)
    fake_llm = RecordingFakeChatModel(
        messages=iter([AIMessage(content=serialized), AIMessage(content=serialized)])
    )
    client = TestClient(create_app(fake_llm))

    response = client.post("/v1/understand", json=_sample_payload())
    assert response.status_code == 200
    assert response.json() == {"status": "failed", "reason": "invalid_json"}
    assert len(fake_llm.recorded_batches) == 2


def test_invalid_allowed_id_and_snake_case_request_return_422() -> None:
    """allowedIds fora do padrão doc#seção ou chave snake_case retorna HTTP 422."""
    client = TestClient(create_app())

    bad_id = client.post(
        "/v1/understand",
        json=_sample_payload(allowedIds=["regulamento-v2 7.2"]),
    )
    assert bad_id.status_code == 422

    snake_payload = _sample_payload()
    del snake_payload["requestId"]
    snake_payload["request_id"] = "req-001"
    snake_resp = client.post("/v1/understand", json=snake_payload)
    assert snake_resp.status_code == 422
