"""Conferência da saída do modelo: número copiado do documento sai, número inventado reprova."""

import json

from lina_ia.graph import drop_document_operands, validate_output
from lina_ia.schemas import RetrievalItem

ITEM = "regulamento-v2#7.2"
ITEM_TEXT = "O resgate pode ser solicitado a partir de 30 dias corridos da data da aplicação."
CANDIDATES = [RetrievalItem(id=ITEM, bm25=1.0, dense=0.5, rrf=0.1)]


def _raw(**fields: object) -> str:
    return json.dumps({"action": "answer", "items": [ITEM], "verdict": "no", **fields})


def test_numero_copiado_do_item_sai_e_a_resposta_passa() -> None:
    """O prazo de 30 dias está no item, não na pergunta: sai o operando e a evidência dele."""
    question = "Dá para sacar antes de completar o prazo?"
    raw = _raw(operands={"days": 30}, evidence={"days": {"value": 30, "span": "30 dias corridos"}})
    parsed, status, reason = validate_output(raw, CANDIDATES, question, [ITEM_TEXT])
    assert (status, reason) == ("ok", None)
    assert parsed is not None
    assert parsed.operands is None
    assert parsed.evidence is None


def test_numero_da_pergunta_fica() -> None:
    """Número que está na pergunta continua, mesmo que o item tenha o mesmo trecho."""
    question = "Apliquei há 30 dias corridos, já posso resgatar?"
    raw = _raw(
        verdict="yes",
        operands={"days": 30},
        evidence={"days": {"value": 30, "span": "30 dias corridos"}},
    )
    parsed, status, _ = validate_output(raw, CANDIDATES, question, [ITEM_TEXT])
    assert status == "ok"
    assert parsed is not None and parsed.operands is not None
    assert parsed.operands.days == 30


def test_numero_que_nao_esta_em_lugar_nenhum_reprova() -> None:
    """Trecho inventado (nem na pergunta nem nos candidatos) continua reprovando."""
    question = "Faz duas semanas que apliquei, já consigo resgatar?"
    raw = _raw(operands={"days": 15}, evidence={"days": {"value": 15, "span": "quinze dias"}})
    parsed, status, reason = validate_output(raw, CANDIDATES, question, [ITEM_TEXT])
    assert parsed is None
    assert status == "invalid_evidence"
    assert reason is not None and "quinze dias" in reason


def test_sem_textos_dos_candidatos_a_conferencia_e_a_de_antes() -> None:
    """Sem item_texts, nada é descartado: o trecho fora da pergunta reprova como antes."""
    question = "Dá para sacar antes de completar o prazo?"
    raw = _raw(operands={"days": 30}, evidence={"days": {"value": 30, "span": "30 dias corridos"}})
    parsed, status, _ = validate_output(raw, CANDIDATES, question)
    assert parsed is None
    assert status == "invalid_evidence"


def test_so_o_numero_copiado_sai_e_o_outro_fica() -> None:
    """Com dois números, sai só o copiado do item; o da pergunta fica com a evidência dele."""
    question = "Quero aplicar US$ 500, quantas cotas compro?"
    fee_text = "Taxa fixa de US$ 10 por aquisição."
    payload = {
        "action": "answer",
        "items": [ITEM],
        "verdict": "value",
        "operands": {"amountUsd": 500, "quotaPrice": 10},
        "evidence": {
            "amountUsd": {"value": 500, "span": "US$ 500"},
            "quotaPrice": {"value": 10, "span": "US$ 10"},
        },
    }
    cleaned = drop_document_operands(payload, question, [fee_text])
    assert cleaned == {
        "action": "answer",
        "items": [ITEM],
        "verdict": "value",
        "operands": {"amountUsd": 500},
        "evidence": {"amountUsd": {"value": 500, "span": "US$ 500"}},
    }
    # A entrada não muda.
    assert payload["operands"] == {"amountUsd": 500, "quotaPrice": 10}
