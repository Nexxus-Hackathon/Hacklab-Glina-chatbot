"""Testes unitários das regras estritas alinhadas a packages/contract/src/ia.ts."""

import copy

import pytest
from pydantic import TypeAdapter, ValidationError

from lina_ia.schemas import UnderstandRequest, UnderstandResponse

_RESPONSE_ADAPTER: TypeAdapter[UnderstandResponse] = TypeAdapter(UnderstandResponse)


def _base_request() -> dict[str, object]:
    return {
        "requestId": "req-001",
        "question": "Apliquei há duas semanas e enviei 2 documentos com US$ 100.",
        "referenceDate": "2026-12-03",
        "baseVersion": "v2-hash",
        "allowedIds": ["regulamento-v2#7.2", "kyc-v1#3.1"],
        "deadlineMs": 4500,
        "attempt": 1,
    }


def _base_ok_response() -> dict[str, object]:
    return {
        "status": "ok",
        "action": "answer",
        "items": ["regulamento-v2#7.2"],
        "verdict": "not_yet",
        "retrieval": [{"id": "regulamento-v2#7.2", "bm25": 4.2, "dense": 0.81, "rrf": 0.032}],
        "meta": {
            "provider": "fake",
            "model": "fake-model",
            "latencyMs": 120,
            "attempts": 1,
            "tried": [{"name": "fake", "status": "ok"}],
        },
    }


def test_docs_sent_must_be_non_negative_integer() -> None:
    """docsSent aceita inteiro >= 0 e recusa lista, negativo, float, bool e null."""
    for valid in (0, 3):
        resp = copy.deepcopy(_base_ok_response())
        resp["operands"] = {"docsSent": valid}
        parsed = _RESPONSE_ADAPTER.validate_python(resp)
        assert parsed.status == "ok"

    for invalid in (["rg", "cpf"], -1, 1.5, True, "2", None):
        resp = copy.deepcopy(_base_ok_response())
        resp["operands"] = {"docsSent": invalid}
        with pytest.raises(ValidationError):
            _RESPONSE_ADAPTER.validate_python(resp)


def test_numeric_operand_bounds_and_types() -> None:
    """days exige inteiro >= 0; amountUsd e quotaPrice exigem números finitos >= 0."""
    valid_resp = copy.deepcopy(_base_ok_response())
    valid_resp["operands"] = {"days": 0, "amountUsd": 0, "quotaPrice": 10.5}
    assert _RESPONSE_ADAPTER.validate_python(valid_resp).status == "ok"

    for bad_days in (-1, 1.5, "14", True):
        resp = copy.deepcopy(_base_ok_response())
        resp["operands"] = {"days": bad_days}
        with pytest.raises(ValidationError):
            _RESPONSE_ADAPTER.validate_python(resp)

    for field_name in ("amountUsd", "quotaPrice"):
        for bad_val in (-1, -0.01, float("nan"), float("inf"), "100", True):
            resp = copy.deepcopy(_base_ok_response())
            resp["operands"] = {field_name: bad_val}
            with pytest.raises(ValidationError):
                _RESPONSE_ADAPTER.validate_python(resp)


def test_evidence_value_must_be_number_and_match_operand() -> None:
    """evidence.value deve ser número finito e cada chave exige operando correspondente."""
    valid_resp = copy.deepcopy(_base_ok_response())
    valid_resp["operands"] = {"days": 14, "amountUsd": 1980.5}
    valid_resp["evidence"] = {
        "days": {"value": 14, "span": "duas semanas"},
        "amountUsd": {"value": 1980.5, "span": "US$ 1.980,50"},
    }
    assert _RESPONSE_ADAPTER.validate_python(valid_resp).status == "ok"

    for bad_value in ("14", ["rg"], True, float("nan"), float("inf")):
        resp = copy.deepcopy(_base_ok_response())
        resp["operands"] = {"days": 14}
        resp["evidence"] = {"days": {"value": bad_value, "span": "duas semanas"}}
        with pytest.raises(ValidationError):
            _RESPONSE_ADAPTER.validate_python(resp)

    no_operands = copy.deepcopy(_base_ok_response())
    no_operands["evidence"] = {"days": {"value": 14, "span": "duas semanas"}}
    with pytest.raises(ValidationError):
        _RESPONSE_ADAPTER.validate_python(no_operands)

    mismatched_operand = copy.deepcopy(_base_ok_response())
    mismatched_operand["operands"] = {"amountUsd": 100}
    mismatched_operand["evidence"] = {"days": {"value": 14, "span": "duas semanas"}}
    with pytest.raises(ValidationError):
        _RESPONSE_ADAPTER.validate_python(mismatched_operand)

    unknown_key = copy.deepcopy(_base_ok_response())
    unknown_key["operands"] = {"days": 14}
    unknown_key["evidence"] = {"weeks": {"value": 2, "span": "duas semanas"}}
    with pytest.raises(ValidationError):
        _RESPONSE_ADAPTER.validate_python(unknown_key)


def test_action_items_and_verdict_rules() -> None:
    """not_covered exige items=[] e verdict='info'; answer e conflict exigem >= 1 item."""
    not_covered = copy.deepcopy(_base_ok_response())
    not_covered["action"] = "not_covered"
    not_covered["items"] = []
    not_covered["verdict"] = "info"
    assert _RESPONSE_ADAPTER.validate_python(not_covered).status == "ok"

    not_covered_with_items = copy.deepcopy(not_covered)
    not_covered_with_items["items"] = ["regulamento-v2#7.2"]
    with pytest.raises(ValidationError):
        _RESPONSE_ADAPTER.validate_python(not_covered_with_items)

    for bad_verdict in ("yes", "no", "not_yet", "value"):
        bad_nc = copy.deepcopy(not_covered)
        bad_nc["verdict"] = bad_verdict
        with pytest.raises(ValidationError):
            _RESPONSE_ADAPTER.validate_python(bad_nc)

    for action in ("answer", "conflict"):
        empty_items = copy.deepcopy(_base_ok_response())
        empty_items["action"] = action
        empty_items["items"] = []
        empty_items["verdict"] = "info"
        with pytest.raises(ValidationError):
            _RESPONSE_ADAPTER.validate_python(empty_items)

    conflict_ok = copy.deepcopy(_base_ok_response())
    conflict_ok["action"] = "conflict"
    conflict_ok["items"] = ["regulamento-v2#2.6", "faq-v1#4.8"]
    conflict_ok["verdict"] = "info"
    assert _RESPONSE_ADAPTER.validate_python(conflict_ok).status == "ok"


def test_item_id_format_enforced_everywhere() -> None:
    """IDs devem seguir o padrão doc#seção em allowedIds, items e retrieval[].id."""
    for valid_id in ("regulamento-v2#7.2", "faq-v1#4.10", "doc-1#1.2.3"):
        req = _base_request()
        req["allowedIds"] = [valid_id]
        UnderstandRequest.model_validate(req)

    for invalid_id in ("regulamento-v2 7.2", "REGULAMENTO#7.2", "doc#a", "doc#", "#1", ""):
        req = _base_request()
        req["allowedIds"] = [invalid_id]
        with pytest.raises(ValidationError):
            UnderstandRequest.model_validate(req)

        resp_items = copy.deepcopy(_base_ok_response())
        resp_items["items"] = [invalid_id]
        with pytest.raises(ValidationError):
            _RESPONSE_ADAPTER.validate_python(resp_items)

        resp_ret = copy.deepcopy(_base_ok_response())
        resp_ret["retrieval"] = [{"id": invalid_id, "bm25": 1.0, "dense": 0.5, "rrf": 0.1}]
        with pytest.raises(ValidationError):
            _RESPONSE_ADAPTER.validate_python(resp_ret)


def test_request_field_by_field_matches_ts_contract() -> None:
    """Valida todos os campos de UnderstandRequest e recusa camelCase incorreto/null/extras."""
    UnderstandRequest.model_validate(_base_request())

    retry_req = _base_request()
    retry_req["attempt"] = 2
    retry_req["feedback"] = "item fora dos candidatos"
    assert UnderstandRequest.model_validate(retry_req).feedback == "item fora dos candidatos"

    invalid_requests: list[dict[str, object]] = [
        {**_base_request(), "extra": 1},
        {**_base_request(), "requestId": ""},
        {**_base_request(), "requestId": "   "},
        {**_base_request(), "question": "   "},
        {**_base_request(), "baseVersion": ""},
        {**_base_request(), "referenceDate": "2026-02-30"},
        {**_base_request(), "referenceDate": "15/09/2026"},
        {**_base_request(), "referenceDate": " 2026-12-03"},
        {**_base_request(), "deadlineMs": 0},
        {**_base_request(), "deadlineMs": True},
        {**_base_request(), "attempt": 0},
        {**_base_request(), "attempt": 1.5},
        {**_base_request(), "feedback": "   "},
        {**_base_request(), "feedback": None},
    ]
    for bad in invalid_requests:
        with pytest.raises(ValidationError):
            UnderstandRequest.model_validate(bad)

    snake_case = _base_request()
    del snake_case["requestId"]
    snake_case["request_id"] = "req-001"
    with pytest.raises(ValidationError):
        UnderstandRequest.model_validate(snake_case)
