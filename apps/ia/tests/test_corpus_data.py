"""Os arquivos que a API gera para este serviço (`data/`): existem e têm o formato esperado.

Se um teste daqui falhar depois de mudar documentos ou gabarito, rode na raiz do repositório:

    npm run corpus:export -w @app/api

O teste em Node (`corpus.export.test.ts`) confere que o conteúdo é o atual.
"""

import json
from pathlib import Path

from lina_ia.corpus import corpus_path, default_data_dir, load_corpus
from lina_ia.evaluation import EVAL_SETS, load_eval_dev

_FIXTURES_DIR = (
    Path(__file__).resolve().parents[3] / "packages" / "contract" / "src" / "fixtures" / "ia"
)


def test_corpus_json_existe_e_tem_o_formato() -> None:
    """corpus.json: base em SHA-256, documentos com vigência, itens com texto e palavras-chave."""
    path = default_data_dir() / "corpus.json"
    assert path.is_file(), "rode npm run corpus:export -w @app/api"
    assert corpus_path({}) == path
    corpus = load_corpus(path)
    assert len(corpus.base_version) == 64
    assert {doc.status for doc in corpus.documents} == {"current", "archived"}
    archived = [doc for doc in corpus.documents if doc.status == "archived"]
    assert all(doc.valid_until for doc in archived)
    assert any(doc.replaces for doc in corpus.documents)
    assert all(item.text.strip() for item in corpus.items)


def test_corpus_json_sem_resumo_simples() -> None:
    """O serviço de IA nunca recebe o resumo (`plain`) que a API mostra."""
    raw = (default_data_dir() / "corpus.json").read_text(encoding="utf-8")
    assert '"plain"' not in raw
    items = [item for doc in json.loads(raw)["documents"] for item in doc["items"]]
    assert {key for item in items for key in item} == {
        "id",
        "document",
        "version",
        "section",
        "text",
        "keywords",
    }


def test_versao_vigente_troca_no_dia_da_nova_versao() -> None:
    """Mesma regra de vigência da API: no dia da troca vale a versão nova."""
    corpus = load_corpus()
    assert "regulamento-v1#7.2" in corpus.in_force_ids("2026-09-30")
    assert "regulamento-v2#7.2" not in corpus.in_force_ids("2026-09-30")
    assert "faq-v1#4.1" not in corpus.in_force_ids("2026-09-30")
    assert "regulamento-v2#7.2" in corpus.in_force_ids("2026-10-01")
    assert "faq-v1#4.1" in corpus.in_force_ids("2026-10-01")
    assert "regulamento-v1#7.2" not in corpus.in_force_ids("2026-10-01")
    # antes do cenário, nada vale
    assert corpus.in_force_ids("2025-12-31") == []


def test_ids_do_exemplo_do_contrato_existem_no_corpus() -> None:
    """Os allowedIds do exemplo de pedido do contrato são ids reais do corpus."""
    request = json.loads((_FIXTURES_DIR / "understand-request.json").read_text("utf-8"))
    corpus = load_corpus()
    assert all(corpus.item(item_id) is not None for item_id in request["allowedIds"])


def test_eval_dev_json_existe_e_so_tem_conjuntos_de_desenvolvimento() -> None:
    """eval-dev.json: mesma base do corpus, só conjuntos de desenvolvimento, itens que existem."""
    corpus = load_corpus()
    evaluation = load_eval_dev()
    assert evaluation.base_version == corpus.base_version
    assert {case.set for case in evaluation.cases} == set(EVAL_SETS)
    for case in evaluation.cases:
        for item_id in [*case.expected.items, *case.expected.equivalent]:
            assert corpus.item(item_id) is not None, f"{case.id}: {item_id}"
        if case.expected.kind == "refused":
            assert case.expected.action is None
