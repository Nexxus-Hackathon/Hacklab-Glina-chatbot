"""Valida os modelos Pydantic contra exemplos em packages/contract/src/fixtures/ia."""

import json
from pathlib import Path

import pytest
from pydantic import TypeAdapter

from lina_ia.schemas import UnderstandRequest, UnderstandResponse

_FIXTURES_DIR = (
    Path(__file__).resolve().parents[3] / "packages" / "contract" / "src" / "fixtures" / "ia"
)
_RESPONSE_ADAPTER: TypeAdapter[UnderstandResponse] = TypeAdapter(UnderstandResponse)


def test_contract_ia_fixtures() -> None:
    """Carrega e valida todos os JSONs de packages/contract/src/fixtures/ia, se existirem."""
    if not _FIXTURES_DIR.exists():
        pytest.skip("Pasta packages/contract/src/fixtures/ia ainda não existe neste branch")

    fixture_files = sorted(_FIXTURES_DIR.glob("*.json"))
    if not fixture_files:
        pytest.skip("Pasta packages/contract/src/fixtures/ia ainda não possui arquivos JSON")

    for fixture_path in fixture_files:
        data = json.loads(fixture_path.read_text(encoding="utf-8"))
        assert isinstance(data, dict), f"Fixture {fixture_path.name} deve ser um objeto JSON"

        if "request" in data or "response" in data:
            if "request" in data:
                UnderstandRequest.model_validate(data["request"])
            if "response" in data:
                _RESPONSE_ADAPTER.validate_python(data["response"])
        elif "requestId" in data:
            UnderstandRequest.model_validate(data)
        elif "status" in data:
            _RESPONSE_ADAPTER.validate_python(data)
        else:
            pytest.fail(f"Formato de fixture não reconhecido em {fixture_path.name}")
