"""Busca híbrida, queda para BM25 e normalização de texto. Embedder falso, sem rede."""

import logging

import numpy as np
import pytest
from tests.helpers import FakeEmbedder, corpus

import lina_ia.retrieval as retrieval
from lina_ia.app import UnderstandService
from lina_ia.retrieval import RRF_K, HybridRetriever, load_embedder
from lina_ia.text import normalize, span_in_question, tokenize

DATE = "2026-12-03"


def _retriever(embedder: FakeEmbedder | None = None) -> HybridRetriever:
    return HybridRetriever(corpus(), embedder)


def test_busca_so_entre_allowed_ids() -> None:
    """Nenhum candidato fora de allowedIds, mesmo que case melhor com a pergunta."""
    allowed = ["taxas-v1#2.1", "taxas-v1#2.2", "kyc-v1#3.1"]
    hits = _retriever(FakeEmbedder()).search("Quando posso pedir o resgate?", allowed)
    assert {hit.id for hit in hits} <= set(allowed)
    assert "regulamento-v2#7.2" not in {hit.id for hit in hits}


def test_hibrida_junta_bm25_e_denso_por_rrf() -> None:
    """A pontuação final é a soma de 1/(k + posição) nas duas listas."""
    allowed = corpus().in_force_ids(DATE)
    built = _retriever(FakeEmbedder())
    question = "Quando posso pedir o resgate?"
    hits = built.search(question, allowed, top_k=None)
    bm25_rank = {
        h.id: r for r, h in enumerate(built.search(question, allowed, mode="bm25", top_k=None), 1)
    }
    dense_rank = {
        h.id: r for r, h in enumerate(built.search(question, allowed, mode="dense", top_k=None), 1)
    }
    for hit in hits:
        expected = 1 / (RRF_K + dense_rank[hit.id])
        if hit.id in bm25_rank:
            expected += 1 / (RRF_K + bm25_rank[hit.id])
        assert hit.rrf == pytest.approx(expected), hit.id
    assert {"faq-v1#4.4", "regulamento-v2#7.2"} <= {hit.id for hit in hits[:8]}
    assert all(type(value) is float for hit in hits for value in (hit.bm25, hit.dense, hit.rrf))
    assert [hit.rrf for hit in hits] == sorted((hit.rrf for hit in hits), reverse=True)


def test_top8_por_padrao() -> None:
    """Sem top_k, a busca devolve os 8 melhores."""
    hits = _retriever(FakeEmbedder()).search("taxa", corpus().in_force_ids(DATE))
    assert len(hits) == 8


def test_denso_acha_por_sinonimo_o_que_o_bm25_nao_acha() -> None:
    """Outras palavras: "tirar meu dinheiro" não tem termo do 7.2, mas o denso o põe entre os 8."""
    allowed = corpus().in_force_ids(DATE)
    question = "Dá pra tirar meu dinheiro com duas semanas?"
    lexical = _retriever(None).search(question, allowed)
    hybrid = _retriever(FakeEmbedder()).search(question, allowed)
    assert "regulamento-v2#7.2" not in [hit.id for hit in lexical]
    assert "regulamento-v2#7.2" in [hit.id for hit in hybrid]


def test_sem_modelo_cai_para_bm25_e_registra(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """Sem o modelo de embeddings (ex.: sem rede), a busca segue só com BM25 e o log diz por quê."""

    class Offline:
        def __init__(self, *args: object, **kwargs: object) -> None:
            raise OSError("sem rede")

    monkeypatch.setattr(retrieval, "FastEmbedEmbedder", Offline)
    embedder, why = load_embedder({"IA_EMBEDDINGS": "on"})
    assert embedder is None
    assert "OSError" in why

    with caplog.at_level(logging.WARNING, logger="lina_ia"):
        built = UnderstandService.from_env({"IA_EMBEDDINGS": "on"})
    assert built.retriever.mode == "bm25"
    assert "só com BM25" in caplog.text

    hits = built.retriever.search("prazo do resgate", corpus().in_force_ids(DATE))
    assert hits and all(hit.dense == 0.0 and hit.bm25 > 0 for hit in hits)


def test_embeddings_desligados_por_variavel() -> None:
    """IA_EMBEDDINGS=off desliga a busca densa sem mexer no código."""
    embedder, why = load_embedder({"IA_EMBEDDINGS": "off"})
    assert embedder is None
    assert "IA_EMBEDDINGS" in why


def test_vetores_dos_itens_calculados_uma_vez_ao_subir() -> None:
    """Os vetores dos itens saem numa chamada só; cada busca calcula só o da pergunta."""
    embedder = FakeEmbedder()
    built = _retriever(embedder)
    assert embedder.calls == 1
    built.search("resgate", corpus().in_force_ids(DATE))
    built.search("taxa", corpus().in_force_ids(DATE))
    assert embedder.calls == 3


def test_modos_bm25_denso_e_hibrido() -> None:
    """O modo pode ser escolhido por busca (para medir cada um)."""
    built = _retriever(FakeEmbedder())
    allowed = corpus().in_force_ids(DATE)
    dense = built.search("resgate", allowed, mode="dense", top_k=None)
    assert len(dense) == len(allowed)
    bm25 = built.search("resgate", allowed, mode="bm25", top_k=None)
    assert all(hit.bm25 > 0 for hit in bm25)
    assert built.mode == "hybrid"


def test_pergunta_so_com_stopwords_nao_quebra() -> None:
    """Pergunta sem termo de busca: BM25 vazio, o denso ainda ordena."""
    hits = _retriever(FakeEmbedder()).search("o que é?", corpus().in_force_ids(DATE))
    assert len(hits) == 8
    assert all(hit.bm25 == 0.0 for hit in hits)


def test_normalizacao_pt_minusculas_sem_acento() -> None:
    """Minúsculas e sem acento, sem stopwords."""
    assert normalize("Aplicação MÍNIMA") == "aplicacao minima"
    assert tokenize("Qual é a aplicação mínima?") == ["aplicacao", "minima"]


@pytest.mark.parametrize(
    ("span", "question", "expected"),
    [
        ("duas semanas", "Apliquei há DUAS   semanas.", True),
        ("aplicação", "aplicacao", True),
        ("25 dias", "Faz 125 dias", False),
        ("US$ 10", "Converto US$ 10.000", False),
        ("US$ 10", "Converto US$ 10, quantas?", True),
        ("", "qualquer", False),
    ],
)
def test_trecho_na_pergunta_igual_ao_contrato(span: str, question: str, expected: bool) -> None:
    """Mesmas regras do spanInQuestion do contrato em TypeScript."""
    assert span_in_question(span, question) is expected


def test_vetores_sao_unitarios() -> None:
    """O embedder falso devolve linhas de norma 1, como o de verdade."""
    vectors = FakeEmbedder().embed(["resgate em 30 dias", "taxa"])
    assert np.allclose(np.linalg.norm(vectors, axis=1), 1.0)
