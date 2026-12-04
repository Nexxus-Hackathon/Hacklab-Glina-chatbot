"""Peças dos testes: embedder falso, modelos de chat falsos e o serviço com eles. Sem rede."""

import hashlib
import json
import threading
import time
from collections.abc import Iterable, Iterator, Sequence

import numpy as np
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatResult
from pydantic import Field

from lina_ia.app import UnderstandService
from lina_ia.corpus import Corpus, load_corpus
from lina_ia.providers import Budget, BudgetLimits, Provider, ProviderChain, ProviderSpec
from lina_ia.retrieval import HybridRetriever, Vectors
from lina_ia.text import tokenize

# Sinônimos que o embedder falso junta no mesmo "sentido", para imitar a busca densa sem baixar
# modelo.
_CONCEPTS = {
    "tirar": "resgate",
    "sacar": "resgate",
    "saque": "resgate",
    "resgatar": "resgate",
    "resgate": "resgate",
    "dinheiro": "resgate",
    "semanas": "dias",
    "dias": "dias",
    "tarifa": "taxa",
    "custa": "taxa",
    "taxa": "taxa",
}


class FakeEmbedder:
    """Saco de palavras com sinônimos em 128 dimensões: imita a busca densa nos testes."""

    name = "fake-embedder"

    def __init__(self, dims: int = 128) -> None:
        self.dims = dims
        self.calls = 0

    def embed(self, texts: Sequence[str]) -> Vectors:
        self.calls += 1
        out = np.zeros((len(texts), self.dims), dtype=np.float32)
        for row, text in enumerate(texts):
            for word in tokenize(text):
                concept = _CONCEPTS.get(word, word)
                digest = hashlib.sha256(concept.encode()).digest()
                out[row, int.from_bytes(digest[:4], "big") % self.dims] += 1.0
        norms = np.linalg.norm(out, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return (out / norms).astype(np.float32)


class RecordingFakeChatModel(GenericFakeChatModel):
    """Modelo falso que devolve as mensagens do roteiro e registra o que recebeu em cada chamada."""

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


class SlowFakeChatModel(RecordingFakeChatModel):
    """Modelo falso que demora antes de responder."""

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


class FakeApiError(Exception):
    """Erro de API com `status_code`, como os dos SDKs (groq, openai, anthropic)."""

    def __init__(self, status_code: int, body: dict[str, object] | None = None) -> None:
        super().__init__(f"HTTP {status_code} sk-segredo-que-nao-pode-vazar")
        self.status_code = status_code
        self.body = body


class APITimeoutError(Exception):
    """Mesmo nome da classe de prazo dos SDKs."""


class FailingChatModel(RecordingFakeChatModel):
    """Modelo falso que sempre falha: HTTP `status` ou, sem status, prazo estourado no cliente."""

    messages: Iterator[AIMessage] = Field(default_factory=lambda: iter([]))
    status: int | None = None

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: object,
    ) -> ChatResult:
        self.recorded_batches.append(list(messages))
        if self.status is None:
            raise APITimeoutError("prazo do cliente")
        raise FakeApiError(self.status)


class SchemaRejectedChatModel(RecordingFakeChatModel):
    """Modelo falso recusado pela Groq: 400 `json_validate_failed`, com o JSON gerado no corpo."""

    messages: Iterator[AIMessage] = Field(default_factory=lambda: iter([]))
    generated: str = ""
    code: str = "json_validate_failed"

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: object,
    ) -> ChatResult:
        self.recorded_batches.append(list(messages))
        body: dict[str, object] = {
            "error": {
                "message": "Generated JSON does not match the expected schema",
                "code": self.code,
                "failed_generation": self.generated,
            }
        }
        raise FakeApiError(400, body)


class BlockingChatModel(RecordingFakeChatModel):
    """Modelo falso que só responde quando o teste soltar o `release`."""

    release: threading.Event = Field(default_factory=threading.Event)
    started: threading.Event = Field(default_factory=threading.Event)

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: object,
    ) -> ChatResult:
        self.recorded_batches.append(list(messages))
        self.started.set()
        self.release.wait(timeout=5)
        return GenericFakeChatModel._generate(
            self, messages, stop=stop, run_manager=run_manager, **kwargs
        )


def ai(payload: object, *, input_tokens: int = 0, output_tokens: int = 0) -> AIMessage:
    """Resposta do modelo: JSON (ou o texto, se `payload` for str), com uso de tokens opcional."""
    content = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
    if input_tokens or output_tokens:
        return AIMessage(
            content=content,
            usage_metadata={
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
                "total_tokens": input_tokens + output_tokens,
            },
        )
    return AIMessage(content=content)


def scripted(*replies: object) -> RecordingFakeChatModel:
    return RecordingFakeChatModel(messages=iter([ai(reply) for reply in replies]))


def provider(
    model: RecordingFakeChatModel,
    *,
    name: str = "fake",
    model_name: str = "fake-model",
    limits: BudgetLimits | None = None,
    max_concurrent: int = 2,
) -> Provider:
    return Provider(
        ProviderSpec(name, model_name),
        model,
        budget=Budget(limits or BudgetLimits()),
        max_concurrent=max_concurrent,
    )


_CORPUS: Corpus | None = None


def corpus() -> Corpus:
    global _CORPUS
    if _CORPUS is None:
        _CORPUS = load_corpus()
    return _CORPUS


def service(
    providers: Iterable[Provider], *, embedder: FakeEmbedder | None = None
) -> UnderstandService:
    """O serviço com o corpus versionado, a busca híbrida com o embedder falso e a cadeia dada."""
    base = corpus()
    return UnderstandService(
        corpus=base,
        retriever=HybridRetriever(base, embedder if embedder is not None else FakeEmbedder()),
        chain=ProviderChain(list(providers)),
    )
