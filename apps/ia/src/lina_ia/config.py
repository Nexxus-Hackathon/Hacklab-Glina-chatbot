"""Configuração básica e isolamento de telemetria do serviço de IA."""

import os


def disable_telemetry() -> None:
    """Desliga a telemetria do LangSmith e do ONNX Runtime (embeddings) no processo atual.

    Precisa rodar antes de o onnxruntime ser importado: por isso o pacote chama esta função ao ser
    importado.
    """
    os.environ["LANGSMITH_TRACING"] = "false"
    os.environ["LANGCHAIN_TRACING_V2"] = "false"
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
