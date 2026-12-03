# Contexto: apps/ia
FROM python:3.12-slim AS builder

# Copia o binário fixo do uv para garantir builds reproduzíveis.
COPY --from=ghcr.io/astral-sh/uv:0.12.7 /uv /uvx /bin/

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv

# Primeiro só os manifestos para reaproveitar a camada de dependências quando o código muda.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

# O modelo de embeddings (~0,22 GB, ONNX quantizado) é baixado aqui e fica dentro da imagem: o serviço
# sobe sem rede para o Hugging Face. Fica antes do código para o cache não baixar de novo a cada mudança.
ARG EMBEDDING_MODEL=sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2
RUN ORT_DISABLE_TELEMETRY=1 /app/.venv/bin/python -c "from fastembed import TextEmbedding; TextEmbedding('${EMBEDDING_MODEL}', cache_dir='/app/models')"

COPY README.md ./
COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

FROM python:3.12-slim AS runtime

RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --no-create-home app

WORKDIR /app
COPY --from=builder --chown=app:app /app/.venv /app/.venv
COPY --from=builder --chown=app:app /app/models /app/models
# O corpus que a API exporta (npm run corpus:export -w @app/api): a busca e o prompt leem daqui.
COPY --chown=app:app data/corpus.json /app/data/corpus.json

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    LANGSMITH_TRACING=false \
    LANGCHAIN_TRACING_V2=false \
    ORT_DISABLE_TELEMETRY=1 \
    IA_CORPUS_PATH=/app/data/corpus.json \
    FASTEMBED_CACHE_PATH=/app/models \
    HF_HUB_OFFLINE=1 \
    IA_EMBEDDING_THREADS=1

USER app
EXPOSE 8000

# Ao subir, o serviço carrega o modelo e calcula os vetores dos itens: alguns segundos antes de ficar saudável.
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=3).read()"]

# Um único worker: o orçamento de cada provedor fica num processo só.
CMD ["uvicorn", "--factory", "lina_ia.app:create_app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
