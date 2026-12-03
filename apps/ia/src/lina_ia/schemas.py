"""Modelos Pydantic estritos do contrato interno de apps/ia."""

import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator
from pydantic.alias_generators import to_camel

Action = Literal["answer", "not_covered", "conflict"]
Verdict = Literal["yes", "no", "not_yet", "value", "info"]
FailureReason = Literal["timeout", "quota", "invalid_json", "all_providers_failed"]
EvidenceValue = int | float | str | bool | list[str]

_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class StrictModel(BaseModel):
    """Modelo base que rejeita campos desconhecidos e aceita camelCase."""

    model_config = ConfigDict(
        extra="forbid",
        alias_generator=to_camel,
        populate_by_name=True,
    )


class HealthResponse(StrictModel):
    """Resposta do endpoint de verificação de saúde."""

    ok: Literal[True] = True


class UnderstandRequest(StrictModel):
    """Pedido recebido pela rota POST /v1/understand."""

    request_id: str = Field(min_length=1)
    question: str = Field(min_length=1)
    reference_date: str
    base_version: str = Field(min_length=1)
    allowed_ids: list[str]
    deadline_ms: StrictInt = Field(gt=0)
    attempt: StrictInt = Field(ge=1)
    feedback: str | None = None

    @field_validator("reference_date")
    @classmethod
    def validate_reference_date(cls, value: str) -> str:
        """Valida data no formato AAAA-MM-DD."""
        if not _DATE_PATTERN.match(value):
            raise ValueError("referenceDate deve seguir o formato AAAA-MM-DD")
        date.fromisoformat(value)
        return value

    @field_validator("allowed_ids")
    @classmethod
    def validate_allowed_ids(cls, value: list[str]) -> list[str]:
        """Garante que nenhum item candidato seja vazio."""
        for item_id in value:
            if not item_id.strip():
                raise ValueError("allowedIds não pode conter identificador vazio")
        return value


class Operands(StrictModel):
    """Operandos numéricos ou textuais extraídos da pergunta."""

    days: int | None = None
    amount_usd: int | float | None = None
    quota_price: int | float | None = None
    docs_sent: list[str] | None = None


class EvidenceEntry(StrictModel):
    """Vínculo entre um operando extraído e o trecho literal da pergunta."""

    value: EvidenceValue
    span: str = Field(min_length=1)


class RetrievalItem(StrictModel):
    """Pontuação de um item candidato devolvido pela etapa de recuperação."""

    id: str = Field(min_length=1)
    bm25: float
    dense: float
    rrf: float


class ProviderAttempt(StrictModel):
    """Registro de uma tentativa de execução em um provedor."""

    name: str = Field(min_length=1)
    status: str = Field(min_length=1)


class ResponseMeta(StrictModel):
    """Metadados da execução devolvidos na resposta bem-sucedida."""

    provider: str = Field(min_length=1)
    model: str = Field(min_length=1)
    latency_ms: int | float = Field(ge=0)
    attempts: int = Field(ge=1)
    tried: list[ProviderAttempt]


class LlmUnderstanding(StrictModel):
    """Esquema JSON esperado diretamente da saída do modelo de linguagem."""

    action: Action
    items: list[str]
    verdict: Verdict
    operands: Operands | None = None
    evidence: dict[str, EvidenceEntry] | None = None


class UnderstandOkResponse(StrictModel):
    """Resposta bem-sucedida do endpoint POST /v1/understand."""

    status: Literal["ok"] = "ok"
    action: Action
    items: list[str]
    verdict: Verdict
    operands: Operands | None = None
    evidence: dict[str, EvidenceEntry] | None = None
    retrieval: list[RetrievalItem]
    meta: ResponseMeta


class UnderstandFailedResponse(StrictModel):
    """Resposta de falha controlada do endpoint POST /v1/understand (HTTP 200)."""

    status: Literal["failed"] = "failed"
    reason: FailureReason


UnderstandResponse = Annotated[
    UnderstandOkResponse | UnderstandFailedResponse,
    Field(discriminator="status"),
]
