"""Aplicação FastAPI do serviço de entendimento de perguntas."""

from fastapi import FastAPI
from langchain_core.language_models.chat_models import BaseChatModel

from lina_ia.config import disable_langsmith_telemetry
from lina_ia.graph import build_understanding_graph, run_understanding
from lina_ia.schemas import (
    HealthResponse,
    UnderstandFailedResponse,
    UnderstandRequest,
    UnderstandResponse,
)

disable_langsmith_telemetry()


def create_app(
    chat_model: BaseChatModel | None = None,
    *,
    provider_name: str = "fake",
    model_name: str = "fake",
) -> FastAPI:
    """Cria a instância FastAPI com injeção opcional de modelo de chat."""
    graph = (
        build_understanding_graph(chat_model, provider_name=provider_name)
        if chat_model is not None
        else None
    )

    api = FastAPI(title="Lina IA", version="0.1.0")

    @api.get("/healthz", response_model=HealthResponse)
    def healthz() -> HealthResponse:
        return HealthResponse(ok=True)

    @api.post(
        "/v1/understand",
        response_model=UnderstandResponse,
        response_model_by_alias=True,
        response_model_exclude_none=True,
    )
    def understand(request: UnderstandRequest) -> UnderstandResponse:
        # Nesta etapa não há provedores reais configurados: sem modelo injetado, falha limpa.
        if graph is None:
            return UnderstandFailedResponse(status="failed", reason="all_providers_failed")
        return run_understanding(
            graph,
            request,
            provider_name=provider_name,
            model_name=model_name,
        )

    return api


app = create_app()
