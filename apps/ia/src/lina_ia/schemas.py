"""Modelos Pydantic estritos alinhados ao contrato TypeScript em packages/contract/src/ia.ts."""

import re
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StrictFloat,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

Action = Literal["answer", "not_covered", "conflict"]
Verdict = Literal["yes", "no", "not_yet", "value", "info"]
FailureReason = Literal["timeout", "quota", "invalid_json", "all_providers_failed"]
OperandName = Literal["days", "amountUsd", "quotaPrice", "docsSent"]

# Tetos do contrato (IA_LIMITS em packages/contract/src/ia.ts).
MAX_ITEMS = 5
MAX_RETRIEVAL = 50
MAX_SPAN = 200

_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_ITEM_ID_PATTERN = re.compile(r"^[a-z0-9-]+#[0-9]+(\.[0-9]+)*$")

_OPERAND_ATTRS: dict[OperandName, str] = {
    "days": "days",
    "amountUsd": "amount_usd",
    "quotaPrice": "quota_price",
    "docsSent": "docs_sent",
}


def _require_non_blank(value: str) -> str:
    if not value.strip():
        raise ValueError("deve ser texto não vazio")
    return value


def _validate_item_id(value: str) -> str:
    if not _ITEM_ID_PATTERN.match(value):
        raise ValueError('identificador deve seguir o formato "regulamento-v2#7.2"')
    return value


def _reject_explicit_nulls(data: object, fields: tuple[str, ...]) -> object:
    if isinstance(data, dict):
        for field_name in fields:
            if field_name in data and data[field_name] is None:
                raise ValueError(f"campo opcional '{field_name}' não aceita null")
    return data


NonEmptyStr = Annotated[StrictStr, AfterValidator(_require_non_blank)]
ItemId = Annotated[StrictStr, AfterValidator(_validate_item_id)]
FiniteNumber = StrictInt | Annotated[StrictFloat, Field(allow_inf_nan=False)]
NonNegativeNumber = (
    Annotated[StrictInt, Field(ge=0)] | Annotated[StrictFloat, Field(ge=0, allow_inf_nan=False)]
)
NonNegativeInt = Annotated[StrictInt, Field(ge=0)]
PositiveInt = Annotated[StrictInt, Field(ge=1)]


class StrictModel(BaseModel):
    """Modelo base que rejeita campos desconhecidos e exige chaves camelCase."""

    model_config = ConfigDict(
        extra="forbid",
        alias_generator=to_camel,
        populate_by_name=False,
    )


class HealthResponse(StrictModel):
    """Resposta do endpoint de verificação de saúde."""

    ok: Literal[True] = True


class UnderstandRequest(StrictModel):
    """Pedido recebido pela rota POST /v1/understand."""

    request_id: NonEmptyStr
    question: NonEmptyStr
    reference_date: StrictStr
    base_version: NonEmptyStr
    allowed_ids: list[ItemId]
    deadline_ms: PositiveInt
    attempt: PositiveInt
    feedback: NonEmptyStr | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_null_feedback(cls, data: object) -> object:
        """Recusa feedback nulo explícito, aceitando apenas ausência ou texto."""
        return _reject_explicit_nulls(data, ("feedback",))

    @field_validator("reference_date")
    @classmethod
    def validate_reference_date(cls, value: str) -> str:
        """Valida data real no formato AAAA-MM-DD."""
        if not _DATE_PATTERN.match(value):
            raise ValueError("referenceDate deve seguir o formato AAAA-MM-DD")
        date.fromisoformat(value)
        return value


class Operands(StrictModel):
    """Operandos numéricos extraídos da pergunta."""

    days: NonNegativeInt | None = None
    amount_usd: NonNegativeNumber | None = None
    quota_price: NonNegativeNumber | None = None
    docs_sent: NonNegativeInt | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_null_operands(cls, data: object) -> object:
        """Recusa null explícito nos campos opcionais de operands."""
        return _reject_explicit_nulls(data, ("days", "amountUsd", "quotaPrice", "docsSent"))


class EvidenceEntry(StrictModel):
    """Vínculo entre um número extraído e o trecho literal da pergunta."""

    value: FiniteNumber
    span: Annotated[NonEmptyStr, Field(max_length=MAX_SPAN)]


class RetrievalItem(StrictModel):
    """Pontuação de um item candidato devolvido pela etapa de recuperação."""

    id: ItemId
    bm25: FiniteNumber
    dense: FiniteNumber
    rrf: FiniteNumber


class ProviderAttempt(StrictModel):
    """Registro de uma tentativa de execução em um provedor."""

    name: NonEmptyStr
    status: NonEmptyStr


class ResponseMeta(StrictModel):
    """Metadados da execução devolvidos na resposta bem-sucedida."""

    provider: NonEmptyStr
    model: NonEmptyStr
    latency_ms: NonNegativeNumber
    attempts: PositiveInt
    tried: list[ProviderAttempt]


def _validate_understanding_rules(
    action: Action,
    items: list[str],
    verdict: Verdict,
    operands: Operands | None,
    evidence: dict[OperandName, EvidenceEntry] | None,
) -> None:
    """Aplica as invariantes semânticas do contrato entre action, items, verdict e evidence."""
    if len(items) > MAX_ITEMS:
        raise ValueError(f"items deve ter no máximo {MAX_ITEMS} itens")
    if len(set(items)) != len(items):
        raise ValueError("items não pode repetir um item")
    if action == "not_covered":
        if items:
            raise ValueError("items deve ser vazia quando action for not_covered")
        if verdict != "info":
            raise ValueError("verdict deve ser info quando action for not_covered")
    elif not items:
        raise ValueError(f"items não pode ser vazia quando action for {action}")

    if evidence is not None:
        for operand_name in evidence:
            attr = _OPERAND_ATTRS[operand_name]
            if operands is None or getattr(operands, attr) is None:
                raise ValueError(f"evidence.{operand_name} exige o operando correspondente")


class LlmUnderstanding(StrictModel):
    """Esquema JSON esperado diretamente da saída do modelo de linguagem."""

    action: Action
    items: list[ItemId]
    verdict: Verdict
    operands: Operands | None = None
    evidence: dict[OperandName, EvidenceEntry] | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_null_optionals(cls, data: object) -> object:
        """Recusa null explícito em operands e evidence."""
        return _reject_explicit_nulls(data, ("operands", "evidence"))

    @model_validator(mode="after")
    def validate_rules(self) -> "LlmUnderstanding":
        """Valida consistência entre action, items, verdict, operands e evidence."""
        _validate_understanding_rules(
            self.action,
            self.items,
            self.verdict,
            self.operands,
            self.evidence,
        )
        return self


class UnderstandOkResponse(StrictModel):
    """Resposta bem-sucedida do endpoint POST /v1/understand."""

    status: Literal["ok"] = "ok"
    action: Action
    items: list[ItemId]
    verdict: Verdict
    operands: Operands | None = None
    evidence: dict[OperandName, EvidenceEntry] | None = None
    retrieval: Annotated[list[RetrievalItem], Field(max_length=MAX_RETRIEVAL)]
    meta: ResponseMeta

    @model_validator(mode="before")
    @classmethod
    def reject_null_optionals(cls, data: object) -> object:
        """Recusa null explícito em operands e evidence."""
        return _reject_explicit_nulls(data, ("operands", "evidence"))

    @model_validator(mode="after")
    def validate_rules(self) -> "UnderstandOkResponse":
        """Valida consistência entre action, items, verdict, operands e evidence."""
        _validate_understanding_rules(
            self.action,
            self.items,
            self.verdict,
            self.operands,
            self.evidence,
        )
        return self


class UnderstandFailedResponse(StrictModel):
    """Resposta de falha controlada do endpoint POST /v1/understand (HTTP 200)."""

    status: Literal["failed"] = "failed"
    reason: FailureReason


UnderstandResponse = Annotated[
    UnderstandOkResponse | UnderstandFailedResponse,
    Field(discriminator="status"),
]


# --- POST /v1/incident (packages/contract/src/ia-incident.ts) ------------------------------------

IncidentSeverity = Literal["none", "low", "medium", "high"]

# Tetos do contrato (INCIDENT_LIMITS em ia-incident.ts).
INCIDENT_MAX_TOP = 5
INCIDENT_MAX_ITEMS = 12
INCIDENT_MAX_LINE = 400

_TIMESTAMP_PATTERN = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$"
)
_IPV4_NETWORK = re.compile(r"^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.0/24$")
_IPV6_NETWORK = re.compile(r"^[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){2}::/48$", re.IGNORECASE)


def _validate_timestamp(value: str) -> str:
    if not _TIMESTAMP_PATTERN.match(value):
        raise ValueError("deve ser data e hora ISO 8601")
    datetime.fromisoformat(value.replace("Z", "+00:00"))
    return value


def _validate_network(value: str) -> str:
    """Rede truncada (/24 no IPv4, /48 no IPv6) ou "unknown": nunca IP completo."""
    if value == "unknown" or _IPV6_NETWORK.match(value):
        return value
    v4 = _IPV4_NETWORK.match(value)
    if v4 and all(0 <= int(part) <= 255 for part in v4.groups()):
        return value
    raise ValueError("deve ser rede truncada (/24 ou /48) ou unknown")


Timestamp = Annotated[StrictStr, AfterValidator(_validate_timestamp)]
TruncatedNetwork = Annotated[StrictStr, AfterValidator(_validate_network)]
SectionLine = Annotated[NonEmptyStr, Field(max_length=INCIDENT_MAX_LINE)]
SectionLines = Annotated[list[SectionLine], Field(min_length=1, max_length=INCIDENT_MAX_ITEMS)]


class SnakeModel(BaseModel):
    """Modelo estrito com as chaves como estão no JSON (snake_case nos contadores de evento)."""

    model_config = ConfigDict(extra="forbid")


class IncidentEvents(SnakeModel):
    """Eventos de segurança por tipo na janela."""

    rate_limited: NonNegativeInt
    bad_request: NonNegativeInt
    not_found: NonNegativeInt
    refused: NonNegativeInt
    suspicious: NonNegativeInt
    server_error: NonNegativeInt


class IncidentAlerts(SnakeModel):
    """Alertas disparados por tipo na janela."""

    scan: NonNegativeInt
    brute_force: NonNegativeInt
    injection: NonNegativeInt


class IncidentTopNetwork(StrictModel):
    """Uma das redes com mais eventos."""

    ip: TruncatedNetwork
    events: PositiveInt


class IncidentSummary(StrictModel):
    """O resumo agregado da janela: sem log cru, IP completo nem pergunta."""

    from_: Timestamp = Field(alias="from")
    to: Timestamp
    events: IncidentEvents
    alerts: IncidentAlerts
    ips: NonNegativeInt
    top: Annotated[list[IncidentTopNetwork], Field(max_length=INCIDENT_MAX_TOP)]


class IncidentSections(StrictModel):
    """As três seções do alerta: o que houve, onde olhar e o que fazer agora."""

    what: SectionLines
    where: SectionLines
    now: SectionLines


class IncidentRequest(StrictModel):
    """Pedido recebido pela rota POST /v1/incident."""

    request_id: NonEmptyStr
    severity: IncidentSeverity
    window_minutes: PositiveInt
    summary: IncidentSummary
    template: IncidentSections
    deadline_ms: PositiveInt


class IncidentOkResponse(StrictModel):
    """As seções reescritas pela IA."""

    status: Literal["ok"] = "ok"
    what: SectionLines
    where: SectionLines
    now: SectionLines
    meta: ResponseMeta


IncidentResponse = Annotated[
    IncidentOkResponse | UnderstandFailedResponse,
    Field(discriminator="status"),
]
