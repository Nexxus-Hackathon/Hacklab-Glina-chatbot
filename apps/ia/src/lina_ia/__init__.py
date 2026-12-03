"""Pacote principal do serviço de entendimento com IA."""

from lina_ia.config import disable_langsmith_telemetry

# Garante que nenhuma telemetria do LangSmith seja ativada ao importar o pacote.
disable_langsmith_telemetry()
