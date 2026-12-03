"""Configuração básica e isolamento de telemetria do serviço de IA."""

import os


def disable_langsmith_telemetry() -> None:
    """Desliga explicitamente a telemetria do LangSmith no processo atual."""
    os.environ["LANGSMITH_TRACING"] = "false"
    os.environ["LANGCHAIN_TRACING_V2"] = "false"
