"""Aplicação FastAPI do serviço de IA: POST /v1/understand, POST /v1/incident e GET /healthz.

Subida (uvicorn, um worker só para os orçamentos dos provedores ficarem num processo):

    uvicorn --factory lina_ia.app:create_app --host 0.0.0.0 --port 8000 --workers 1

Ao subir, carrega o corpus (`IA_CORPUS_PATH`), o modelo de embeddings e os vetores dos itens, e
monta a cadeia de provedores a partir do ambiente. Sem provedor configurado, as duas rotas respondem
`{"status": "failed", "reason": "all_providers_failed"}`.
"""

import logging
import os
import threading
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass

from fastapi import FastAPI

from lina_ia.config import disable_langsmith_telemetry
from lina_ia.corpus import Corpus, corpus_path, load_corpus
from lina_ia.graph import UnderstandOutcome, build_understanding_graph, run_understanding
from lina_ia.incident import run_incident
from lina_ia.providers import ProviderChain, TokenUsage, providers_from_env
from lina_ia.retrieval import HybridRetriever, load_embedder
from lina_ia.schemas import (
    HealthResponse,
    IncidentRequest,
    IncidentResponse,
    UnderstandFailedResponse,
    UnderstandRequest,
    UnderstandResponse,
)

disable_langsmith_telemetry()

logger = logging.getLogger("lina_ia")


@dataclass
class UnderstandService:
    """O que as rotas usam: o corpus, a busca e a cadeia de provedores."""

    corpus: Corpus
    retriever: HybridRetriever
    chain: ProviderChain

    def __post_init__(self) -> None:
        self._graph = build_understanding_graph(self.retriever, self.corpus, self.chain)
        self._warned_versions: set[str] = set()

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "UnderstandService":
        source = os.environ if env is None else env
        corpus = load_corpus(corpus_path(source))
        embedder, why = load_embedder(source)
        retriever = HybridRetriever(corpus, embedder)
        if embedder is None:
            logger.warning("busca só com BM25: %s", why)
        else:
            logger.info("busca híbrida: %s", why)
        chain = ProviderChain(providers_from_env(source))
        labels = [provider.spec.label for provider in chain.providers]
        logger.info("cadeia de provedores: %s", ", ".join(labels) or "(nenhum)")
        return cls(corpus=corpus, retriever=retriever, chain=chain)

    def understand(self, request: UnderstandRequest) -> UnderstandOutcome:
        if not self.chain:
            return UnderstandOutcome(
                response=UnderstandFailedResponse(status="failed", reason="all_providers_failed"),
                usage=TokenUsage(),
                provider=None,
                model=None,
                latency_ms=0.0,
                attempts=0,
            )
        if (
            request.base_version != self.corpus.base_version
            and request.base_version not in self._warned_versions
        ):
            # A API cita da base dela e confere tudo; aqui só fica o aviso de corpus desatualizado.
            self._warned_versions.add(request.base_version)
            logger.warning(
                "baseVersion do pedido (%s) diferente do corpus (%s): rode o corpus:export",
                request.base_version[:12],
                self.corpus.base_version[:12],
            )
        return run_understanding(self._graph, request)

    def incident(self, request: IncidentRequest) -> IncidentResponse:
        if not self.chain:
            return UnderstandFailedResponse(status="failed", reason="all_providers_failed")
        return run_incident(self.chain, request)


def create_app(service: UnderstandService | None = None) -> FastAPI:
    """A aplicação. Sem `service`, monta tudo pelo ambiente ao subir (ou no primeiro pedido)."""
    holder: dict[str, UnderstandService] = {}
    lock = threading.Lock()
    if service is not None:
        holder["service"] = service

    def current() -> UnderstandService:
        with lock:
            if "service" not in holder:
                holder["service"] = UnderstandService.from_env()
            return holder["service"]

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if not logging.getLogger().handlers:
            logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
        current()
        yield

    api = FastAPI(title="Lina IA", version="0.2.0", lifespan=lifespan)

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
        return current().understand(request).response

    @api.post(
        "/v1/incident",
        response_model=IncidentResponse,
        response_model_by_alias=True,
        response_model_exclude_none=True,
    )
    def incident(request: IncidentRequest) -> IncidentResponse:
        return current().incident(request)

    return api
