"""Testes unitários do verificador de licenças em Python puro."""

from email.message import Message

from scripts.check_licenses import classify_license, evaluate_packages, license_file_text


def test_accepts_permissive_licenses_and_declared_mpl_exceptions() -> None:
    """Aceita licenças permissivas comuns e apenas as três exceções MPL-2.0 declaradas."""
    report = evaluate_packages(
        [
            ("fastapi", "MIT"),
            ("uvicorn", "BSD-3-Clause"),
            ("pydantic", "MIT License"),
            ("starlette", "Apache-2.0"),
            ("typing-extensions", "Python Software Foundation License"),
            ("certifi", "MPL-2.0"),
            ("orjson", "Apache-2.0 OR MIT"),
            ("tqdm", "MPL-2.0 AND MIT"),
        ]
    )

    assert report.ok
    assert report.total == 8
    assert len(report.accepted_exceptions) == 2
    assert {name for name, _ in report.accepted_exceptions} == {"certifi", "tqdm"}


def test_rejects_copyleft_and_unknown_licenses() -> None:
    """Reprova GPL, AGPL, LGPL, MPL fora das exceções, EPL, CDDL, EUPL, SSPL e desconhecida."""
    packages = [
        ("pkg-gpl", "GPL-3.0"),
        ("pkg-agpl", "AGPL-3.0"),
        ("pkg-lgpl", "LGPL-2.1"),
        ("pkg-mpl", "MPL-2.0"),
        ("pkg-epl", "EPL-2.0"),
        ("pkg-cddl", "CDDL-1.0"),
        ("pkg-eupl", "EUPL-1.2"),
        ("pkg-sspl", "SSPL-1.0"),
        ("pkg-unknown", ""),
        ("pkg-proprietary", "Proprietary"),
        ("certifi", "GPL-3.0"),
    ]
    report = evaluate_packages(packages)

    assert not report.ok
    assert {v.name for v in report.violations} == {name for name, _ in packages}


class _FakeDistribution:
    """Distribuição sem licença nos metadados, só no arquivo `License-File`."""

    def __init__(self, files: dict[str, str]) -> None:
        message = Message()
        for name in files:
            message["License-File"] = name.removeprefix("licenses/")
        self.metadata = message
        self._files = files

    def read_text(self, filename: str) -> str | None:
        return self._files.get(filename)


def test_license_file_used_when_metadata_is_empty() -> None:
    """Sem License nem License-Expression, o texto do arquivo de licença decide (MIT aceito)."""
    mit = "MIT License\n\nCopyright (c) 2024 qdrant\n\nPermission is hereby granted, free of charge"
    dist = _FakeDistribution({"licenses/LICENSE": mit})
    text = license_file_text(dist)
    assert text.startswith("MIT License")
    assert classify_license("py_rust_stemmers", text)[0] == "ok"


def test_license_file_with_copyleft_is_rejected() -> None:
    """O arquivo de licença também é auditado: GPL no arquivo reprova."""
    gpl = "GNU GENERAL PUBLIC LICENSE Version 3, 29 June 2007"
    dist = _FakeDistribution({"LICENSE": gpl})
    text = license_file_text(dist)
    assert classify_license("pacote", text)[0] == "violation"
    assert license_file_text(_FakeDistribution({})) == ""
