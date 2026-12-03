"""Busca híbrida: BM25 (termos) e embeddings densos (sentido), juntos por RRF.

A busca só olha os `allowedIds` do pedido (os itens vigentes na data, calculados pela API) e devolve
os melhores com as três pontuações, que a API registra e o placar usa para medir o recall.

Sem o modelo de embeddings (desligado por `IA_EMBEDDINGS=off`, ou fora do ar ao subir, como num
teste sem rede), a busca segue só com BM25 e o motivo vai para o log.
"""

import logging
import os
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

import bm25s
import numpy as np
import numpy.typing as npt

from lina_ia.corpus import Corpus, CorpusItem
from lina_ia.text import tokenize

logger = logging.getLogger(__name__)

DEFAULT_EMBEDDING_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
TOP_K = 8
RRF_K = 60

EMBEDDINGS_ENV = "IA_EMBEDDINGS"
EMBEDDING_MODEL_ENV = "IA_EMBEDDING_MODEL"
EMBEDDING_THREADS_ENV = "IA_EMBEDDING_THREADS"
CACHE_ENV = "FASTEMBED_CACHE_PATH"

SearchMode = Literal["hybrid", "bm25", "dense"]
Vectors = npt.NDArray[np.float32]


class Embedder(Protocol):
    """Transforma textos em vetores (uma linha por texto)."""

    name: str

    def embed(self, texts: Sequence[str]) -> Vectors: ...


def _unit_rows(vectors: Vectors) -> Vectors:
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    return (vectors / norms).astype(np.float32)


class FastEmbedEmbedder:
    """Embeddings com `fastembed` (ONNX, sem torch). O modelo fica em cache no disco."""

    def __init__(
        self,
        model_name: str = DEFAULT_EMBEDDING_MODEL,
        *,
        cache_dir: str | None = None,
        threads: int | None = None,
        local_files_only: bool = False,
    ) -> None:
        # Import tardio: carregar o onnxruntime custa tempo e memória, e os testes nunca passam por
        # aqui.
        from fastembed import TextEmbedding

        self.name = model_name
        self._model = TextEmbedding(
            model_name=model_name,
            cache_dir=cache_dir,
            threads=threads,
            local_files_only=local_files_only,
            # Sem a arena de memória do ONNX Runtime: medido na imagem, ~140 MB a menos em repouso.
            enable_cpu_mem_arena=False,
        )

    def embed(self, texts: Sequence[str]) -> Vectors:
        vectors = np.asarray(list(self._model.embed(list(texts))), dtype=np.float32)
        return _unit_rows(vectors)


def _flag_off(value: str) -> bool:
    return value.strip().lower() in {"0", "off", "false", "no", "nao", "não"}


def load_embedder(env: Mapping[str, str] | None = None) -> tuple[Embedder | None, str]:
    """O embedder configurado, ou `None` e o motivo (a busca segue só com BM25)."""
    source = os.environ if env is None else env
    if _flag_off(source.get(EMBEDDINGS_ENV, "on")):
        return None, f"{EMBEDDINGS_ENV} desligado"
    model = source.get(EMBEDDING_MODEL_ENV, "").strip() or DEFAULT_EMBEDDING_MODEL
    threads_raw = source.get(EMBEDDING_THREADS_ENV, "").strip()
    threads = int(threads_raw) if threads_raw.isdigit() and int(threads_raw) > 0 else None
    offline = source.get("HF_HUB_OFFLINE", "").strip() in {"1", "true", "True"}
    try:
        embedder = FastEmbedEmbedder(
            model,
            cache_dir=source.get(CACHE_ENV, "").strip() or None,
            threads=threads,
            local_files_only=offline,
        )
    except Exception as exc:
        # Qualquer falha ao carregar (sem rede, sem cache, modelo corrompido) vira busca só com
        # BM25.
        return None, f"modelo {model} indisponível ({type(exc).__name__})"
    return embedder, f"modelo {model}"


def bm25_text(item: CorpusItem) -> str:
    """O que o BM25 indexa: o texto literal do item e as palavras-chave (termos de busca extras)."""
    return " ".join([item.text, *item.keywords])


def dense_text(item: CorpusItem) -> str:
    """O que vira vetor: só o texto literal (palavras-chave soltas puxariam o sentido)."""
    return item.text


@dataclass(frozen=True)
class Hit:
    """Um candidato da busca, com as três pontuações."""

    id: str
    bm25: float
    dense: float
    rrf: float


class HybridRetriever:
    """Índice BM25 e vetores de todos os itens do corpus, calculados uma vez ao subir."""

    def __init__(
        self,
        corpus: Corpus,
        embedder: Embedder | None = None,
        *,
        stem: Callable[[str], str] | None = None,
    ) -> None:
        self._items = corpus.items
        self._position = {item.id: index for index, item in enumerate(self._items)}
        self._stem = stem
        self._bm25 = bm25s.BM25()
        self._bm25.index(
            [tokenize(bm25_text(item), stem) for item in self._items], show_progress=False
        )
        self._embedder = embedder
        self._vectors: Vectors | None = (
            embedder.embed([dense_text(item) for item in self._items]) if embedder else None
        )

    @property
    def mode(self) -> SearchMode:
        """`hybrid` com embeddings; `bm25` sem eles."""
        return "hybrid" if self._vectors is not None else "bm25"

    def search(
        self,
        question: str,
        allowed_ids: Sequence[str],
        *,
        top_k: int | None = TOP_K,
        mode: SearchMode | None = None,
    ) -> list[Hit]:
        """Os melhores itens entre `allowed_ids`, do melhor para o pior.

        Entram só itens que alguma das listas encontrou: no BM25, os de pontuação positiva; nos
        embeddings, todos. `top_k=None` devolve a lista inteira (para medir o MRR).
        """
        chosen = mode or self.mode
        if chosen != "bm25" and self._vectors is None:
            chosen = "bm25"
        allowed = [self._position[i] for i in dict.fromkeys(allowed_ids) if i in self._position]
        if not allowed:
            return []

        query = tokenize(question, self._stem)
        bm25_all = (
            self._bm25.get_scores(query) if query else np.zeros(len(self._items), dtype=np.float32)
        )
        bm25 = {index: float(bm25_all[index]) for index in allowed}
        dense: dict[int, float] = {index: 0.0 for index in allowed}
        if self._vectors is not None and self._embedder is not None:
            query_vector = self._embedder.embed([question])[0]
            scores = self._vectors[allowed] @ query_vector
            dense = {index: float(score) for index, score in zip(allowed, scores, strict=True)}

        order_key = {index: rank for rank, index in enumerate(allowed)}
        bm25_order = sorted(
            (i for i in allowed if bm25[i] > 0), key=lambda i: (-bm25[i], order_key[i])
        )
        dense_order = sorted(allowed, key=lambda i: (-dense[i], order_key[i]))

        rrf: dict[int, float] = {index: 0.0 for index in allowed}
        lists = {"bm25": [bm25_order], "dense": [dense_order], "hybrid": [bm25_order, dense_order]}
        for ranking in lists[chosen]:
            for rank, index in enumerate(ranking, start=1):
                rrf[index] += 1.0 / (RRF_K + rank)

        ranked = sorted(
            (i for i in allowed if rrf[i] > 0),
            key=lambda i: (-rrf[i], -dense[i], -bm25[i], order_key[i]),
        )
        if top_k is not None:
            ranked = ranked[:top_k]
        return [Hit(id=self._items[i].id, bm25=bm25[i], dense=dense[i], rrf=rrf[i]) for i in ranked]
