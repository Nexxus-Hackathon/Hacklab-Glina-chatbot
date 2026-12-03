"""Configuração básica e isolamento de telemetria do serviço de IA."""

import os
from collections.abc import Mapping


def disable_langsmith_telemetry() -> None:
    """Desliga explicitamente a telemetria do LangSmith no processo atual."""
    os.environ["LANGSMITH_TRACING"] = "false"
    os.environ["LANGCHAIN_TRACING_V2"] = "false"


def has_provider_keys(env: Mapping[str, str] | None = None) -> bool:
    """Informa se há alguma chave de provedor configurada no ambiente."""
    source = os.environ if env is None else env
    groq_key = source.get("GROQ_API_KEY", "").strip()
    cf_account = source.get("CF_ACCOUNT_ID", "").strip()
    cf_token = source.get("CF_API_TOKEN", "").strip()
    return bool(groq_key) or bool(cf_account and cf_token)
