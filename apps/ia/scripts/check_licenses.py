"""Verifica as licenças dos pacotes instalados no ambiente Python usando apenas stdlib."""

import re
import sys
from collections.abc import Iterable
from dataclasses import dataclass
from importlib import metadata
from typing import Protocol

# Exceções declaradas: dependências transitivas MPL-2.0 usadas sem modificação.
ALLOWED_MPL_EXCEPTIONS: dict[str, str] = {
    "certifi": "MPL-2.0 — dependência transitiva usada sem modificação",
    "orjson": "MPL-2.0 — dependência transitiva usada sem modificação",
    "tqdm": "MPL-2.0 — dependência transitiva usada sem modificação",
}

_COPYLEFT_RE = re.compile(
    r"(?<![A-Za-z])(?:AGPL|LGPL|GPL|MPL|EPL|CDDL|EUPL|SSPL)(?:[-._ ]?v?\d(?:\.\d)*)?(?![A-Za-z])"
    r"|GNU\s+(?:Affero\s+|Lesser\s+|Library\s+)?General\s+Public\s+License"
    r"|Mozilla\s+Public\s+License"
    r"|Eclipse\s+Public\s+License"
    r"|Common\s+Development\s+and\s+Distribution\s+License"
    r"|European\s+Union\s+Public\s+License"
    r"|Server\s+Side\s+Public\s+License",
    re.IGNORECASE,
)

_MPL_ONLY_RE = re.compile(
    r"^(?:MPL(?:[-._ ]?v?\d(?:\.\d)*)?|Mozilla\s+Public\s+License(?:\s+\d(?:\.\d)*)?)$",
    re.IGNORECASE,
)

_PERMISSIVE_RE = re.compile(
    r"(?<![A-Za-z])(?:MIT(?:\s+License)?|Apache(?:[-._ ]?(?:Software\s+License|License|2\.0|v?2))?"
    r"|BSD(?:[-._ ]?(?:2|3)[-._ ]Clause)?|ISC|PSF(?:[-._ ]?2\.0)?"
    r"|Python\s+Software\s+Foundation(?:\s+License)?|Zlib|Unlicense|CC0[-._ ]?1\.0"
    r"|0BSD|HPND|Public\s+Domain|Permission\s+is\s+hereby\s+granted)(?![A-Za-z])",
    re.IGNORECASE,
)

_UNKNOWN_VALUES = {"", "unknown", "none", "n/a", "na", "proprietary", "other", "osi approved"}


@dataclass(frozen=True)
class PackageViolation:
    """Representa um pacote reprovado na auditoria de licenças."""

    name: str
    license_text: str
    reason: str


@dataclass(frozen=True)
class LicenseReport:
    """Resultado consolidado da auditoria de licenças."""

    total: int
    accepted_exceptions: tuple[tuple[str, str], ...]
    violations: tuple[PackageViolation, ...]

    @property
    def ok(self) -> bool:
        return not self.violations


def normalize_package_name(name: str) -> str:
    """Normaliza nomes de pacotes Python seguindo PEP 503."""
    return re.sub(r"[-_.]+", "-", name).strip().lower()


def extract_license_text(dist_metadata: metadata.PackageMetadata) -> str:
    """Extrai a descrição de licença dos metadados do pacote."""
    expression = (dist_metadata.get("License-Expression") or "").strip()
    if expression and expression.lower() not in {"unknown", "none"}:
        return expression

    classifiers = dist_metadata.get_all("Classifier") or []
    specific_classifiers: list[str] = []
    for classifier in classifiers:
        if not classifier.startswith("License :: "):
            continue
        parts = [part.strip() for part in classifier.split("::")]
        # Ignora o classificador genérico "License :: OSI Approved" sem licença específica.
        if len(parts) <= 2 and parts[-1].lower() == "osi approved":
            continue
        specific_classifiers.append(parts[-1])

    if specific_classifiers:
        return " ; ".join(dict.fromkeys(specific_classifiers))

    raw_license = (dist_metadata.get("License") or "").strip()
    if not raw_license or raw_license.lower() in {"unknown", "none"}:
        return ""
    return raw_license


def classify_license(package_name: str, license_text: str) -> tuple[str, str]:
    """Classifica uma licença como permitida, exceção ou violação."""
    normalized_name = normalize_package_name(package_name)
    cleaned = " ".join(license_text.split())

    if cleaned.lower() in _UNKNOWN_VALUES:
        return "violation", "licença desconhecida ou ausente"

    copyleft_matches = [match.group(0) for match in _COPYLEFT_RE.finditer(cleaned)]
    if copyleft_matches:
        all_mpl = all(_MPL_ONLY_RE.match(token) for token in copyleft_matches)
        if all_mpl and normalized_name in ALLOWED_MPL_EXCEPTIONS:
            return "exception", ALLOWED_MPL_EXCEPTIONS[normalized_name]
        found = ", ".join(dict.fromkeys(copyleft_matches))
        return "violation", f"licença copyleft não permitida ({found})"

    if not _PERMISSIVE_RE.search(cleaned):
        preview = cleaned[:80] + ("..." if len(cleaned) > 80 else "")
        return "violation", f"licença desconhecida ou não permissiva ({preview})"

    return "ok", cleaned


def evaluate_packages(packages: Iterable[tuple[str, str]]) -> LicenseReport:
    """Avalia uma lista de pares (nome_pacote, texto_licenca) sem acessar rede ou disco."""
    total = 0
    accepted_exceptions: list[tuple[str, str]] = []
    violations: list[PackageViolation] = []

    for name, license_text in sorted(packages, key=lambda item: normalize_package_name(item[0])):
        total += 1
        status, detail = classify_license(name, license_text)
        if status == "exception":
            accepted_exceptions.append((name, detail))
        elif status == "violation":
            violations.append(
                PackageViolation(
                    name=name,
                    license_text=license_text or "(vazia)",
                    reason=detail,
                )
            )

    return LicenseReport(
        total=total,
        accepted_exceptions=tuple(accepted_exceptions),
        violations=tuple(violations),
    )


class _Distribution(Protocol):
    """O que a auditoria usa de `importlib.metadata.Distribution`."""

    @property
    def metadata(self) -> metadata.PackageMetadata: ...

    def read_text(self, filename: str) -> str | None: ...


# Só o começo do arquivo: o título e o primeiro parágrafo dizem a licença.
_LICENSE_FILE_PREVIEW = 1500


def license_file_text(dist: _Distribution) -> str:
    """Texto do arquivo de licença do pacote, para quando os metadados não dizem a licença.

    Alguns pacotes (como o py_rust_stemmers, que vem com o fastembed) trazem a licença só no arquivo
    `License-File`, com os campos `License` e `License-Expression` vazios.
    """
    for name in dist.metadata.get_all("License-File") or []:
        for candidate in (f"licenses/{name}", name):
            try:
                text = dist.read_text(candidate)
            except (OSError, UnicodeDecodeError):
                text = None
            if text and text.strip():
                return " ".join(text[:_LICENSE_FILE_PREVIEW].split())
    return ""


def collect_installed_packages() -> list[tuple[str, str]]:
    """Coleta nome e licença de todas as distribuições instaladas no ambiente atual."""
    collected: dict[str, tuple[str, str]] = {}
    for dist in metadata.distributions():
        name = dist.metadata.get("Name") or dist.name
        if not name:
            continue
        key = normalize_package_name(name)
        license_text = extract_license_text(dist.metadata) or license_file_text(dist)
        # Evita duplicatas quando a mesma distribuição aparece em mais de um caminho.
        if key not in collected or (not collected[key][1] and license_text):
            collected[key] = (name, license_text)
    return list(collected.values())


def main() -> int:
    """Executa a auditoria nas dependências instaladas e imprime o resumo."""
    packages = collect_installed_packages()
    report = evaluate_packages(packages)

    if not report.ok:
        print("Licença reprovada nas dependências Python:", file=sys.stderr)
        for violation in report.violations:
            print(
                f"  - {violation.name}: {violation.reason}",
                file=sys.stderr,
            )
        return 1

    print(
        f"Nenhuma licença proibida em {report.total} pacotes "
        f"({len(report.accepted_exceptions)} exceções MPL-2.0 declaradas)."
    )
    for name, detail in report.accepted_exceptions:
        print(f"  exceção declarada: {name} -> {detail}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
