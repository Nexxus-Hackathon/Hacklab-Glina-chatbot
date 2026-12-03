"""Testes unitários do verificador de licenças em Python puro."""

from scripts.check_licenses import evaluate_packages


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
