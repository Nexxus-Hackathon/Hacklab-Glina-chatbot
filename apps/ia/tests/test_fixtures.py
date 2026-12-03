"""Valida os modelos Pydantic contra os exemplos reais de packages/contract/src/fixtures/ia."""

import json
from pathlib import Path

from pydantic import TypeAdapter

from lina_ia.schemas import (
    IncidentOkResponse,
    IncidentRequest,
    IncidentResponse,
    UnderstandFailedResponse,
    UnderstandOkResponse,
    UnderstandRequest,
    UnderstandResponse,
)

_FIXTURES_DIR = (
    Path(__file__).resolve().parents[3] / "packages" / "contract" / "src" / "fixtures" / "ia"
)
_EXPECTED_FILES = {
    "understand-request.json",
    "understand-response-ok.json",
    "understand-response-not-covered.json",
    "understand-response-failed.json",
}
_RESPONSE_ADAPTER: TypeAdapter[UnderstandResponse] = TypeAdapter(UnderstandResponse)
_INCIDENT_ADAPTER: TypeAdapter[IncidentResponse] = TypeAdapter(IncidentResponse)
_INCIDENT_FILES = {
    "incident-request.json",
    "incident-response-ok.json",
    "incident-response-failed.json",
}


def test_contract_ia_fixtures() -> None:
    """Todos os exemplos oficiais do contrato passam na validação estrita sem skip."""
    assert _FIXTURES_DIR.is_dir(), f"Diretório ausente: {_FIXTURES_DIR}"

    # Só os exemplos de /v1/understand: os de /v1/incident (incident-*.json) têm outro formato.
    fixture_files = sorted(_FIXTURES_DIR.glob("understand-*.json"))
    found_names = {path.name for path in fixture_files}
    assert _EXPECTED_FILES.issubset(found_names), (
        f"Fixtures esperadas ausentes: {sorted(_EXPECTED_FILES - found_names)}"
    )

    request_data = json.loads((_FIXTURES_DIR / "understand-request.json").read_text("utf-8"))
    req = UnderstandRequest.model_validate(request_data)

    ok_data = json.loads((_FIXTURES_DIR / "understand-response-ok.json").read_text("utf-8"))
    ok_resp = _RESPONSE_ADAPTER.validate_python(ok_data)
    assert isinstance(ok_resp, UnderstandOkResponse)
    assert ok_resp.action == "answer"
    assert len(ok_resp.items) >= 1
    assert ok_resp.evidence is not None
    assert ok_resp.evidence["days"].span in req.question

    nc_data = json.loads(
        (_FIXTURES_DIR / "understand-response-not-covered.json").read_text("utf-8")
    )
    nc_resp = _RESPONSE_ADAPTER.validate_python(nc_data)
    assert isinstance(nc_resp, UnderstandOkResponse)
    assert nc_resp.action == "not_covered"
    assert nc_resp.items == []
    assert nc_resp.verdict == "info"

    failed_data = json.loads((_FIXTURES_DIR / "understand-response-failed.json").read_text("utf-8"))
    failed_resp = _RESPONSE_ADAPTER.validate_python(failed_data)
    assert isinstance(failed_resp, UnderstandFailedResponse)
    assert failed_resp.status == "failed"

    for fixture_path in fixture_files:
        data = json.loads(fixture_path.read_text(encoding="utf-8"))
        assert isinstance(data, dict), f"Fixture {fixture_path.name} deve ser um objeto JSON"
        if "requestId" in data:
            UnderstandRequest.model_validate(data)
        elif "status" in data:
            _RESPONSE_ADAPTER.validate_python(data)
        else:
            raise AssertionError(f"Formato de fixture não reconhecido em {fixture_path.name}")


def test_contract_incident_fixtures() -> None:
    """Os exemplos de /v1/incident passam nos modelos estritos (incident-*.json)."""
    fixture_files = sorted(_FIXTURES_DIR.glob("incident-*.json"))
    found_names = {path.name for path in fixture_files}
    assert _INCIDENT_FILES.issubset(found_names), (
        f"Fixtures esperadas ausentes: {sorted(_INCIDENT_FILES - found_names)}"
    )

    request = IncidentRequest.model_validate(
        json.loads((_FIXTURES_DIR / "incident-request.json").read_text("utf-8"))
    )
    assert request.summary.top[0].ip.endswith("/24")
    assert request.model_dump(by_alias=True)["summary"]["from"] == request.summary.from_

    ok = _INCIDENT_ADAPTER.validate_python(
        json.loads((_FIXTURES_DIR / "incident-response-ok.json").read_text("utf-8"))
    )
    assert isinstance(ok, IncidentOkResponse)
    assert ok.what and ok.where and ok.now

    failed = _INCIDENT_ADAPTER.validate_python(
        json.loads((_FIXTURES_DIR / "incident-response-failed.json").read_text("utf-8"))
    )
    assert isinstance(failed, UnderstandFailedResponse)

    for fixture_path in fixture_files:
        data = json.loads(fixture_path.read_text(encoding="utf-8"))
        if "requestId" in data:
            IncidentRequest.model_validate(data)
        else:
            _INCIDENT_ADAPTER.validate_python(data)
