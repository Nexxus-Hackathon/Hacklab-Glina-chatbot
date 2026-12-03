# lina-ia (`apps/ia`)

Serviço Python (FastAPI + LangGraph) responsável pelo entendimento estruturado das perguntas de compliance. Nesta etapa contém apenas o esqueleto testável com injeção de modelo de chat (sem provedores reais configurados e sem busca híbrida).

## Como rodar

Pré-requisitos: `uv` e Python 3.12.

```bash
cd apps/ia
uv sync
uv run uvicorn lina_ia.app:app --host 127.0.0.1 --port 8000 --reload
```

Com Docker Compose (perfil `ia`):

```bash
# Produção
COMPOSE_PROFILES=ia docker compose up -d --build

# Desenvolvimento com recarga automática (porta 127.0.0.1:8000)
COMPOSE_PROFILES=ia docker compose -f docker-compose.dev.yml up
```

## Como testar e validar

```bash
cd apps/ia
uv run ruff check
uv run ruff format --check
uv run pytest
uv run python scripts/check_licenses.py
```

Pelo compose de desenvolvimento:

```bash
docker compose -f docker-compose.dev.yml run --rm ia uv run pytest
```

## Contrato interno

### `GET /healthz`

Retorna HTTP 200:

```json
{ "ok": true }
```

### `POST /v1/understand`

Pedido (validação estrita — campos desconhecidos retornam HTTP 422):

```json
{
  "requestId": "req-001",
  "question": "Posso sacar com 14 dias?",
  "referenceDate": "2026-12-03",
  "baseVersion": "abc123",
  "allowedIds": ["regulamento-v2#7.2"],
  "deadlineMs": 2500,
  "attempt": 1,
  "feedback": null
}
```

Resposta bem-sucedida (HTTP 200):

```json
{
  "status": "ok",
  "action": "answer",
  "items": ["regulamento-v2#7.2"],
  "verdict": "not_yet",
  "operands": { "days": 14 },
  "evidence": { "days": { "value": 14, "span": "14 dias" } },
  "retrieval": [{ "id": "regulamento-v2#7.2", "bm25": 0.0, "dense": 0.0, "rrf": 0.0 }],
  "meta": {
    "provider": "fake",
    "model": "fake",
    "latencyMs": 1,
    "attempts": 1,
    "tried": [{ "name": "fake", "status": "ok" }]
  }
}
```

Resposta de falha controlada (HTTP 200, `reason` em `timeout | quota | invalid_json | all_providers_failed`):

```json
{ "status": "failed", "reason": "all_providers_failed" }
```

Sem provedor configurado, `POST /v1/understand` retorna `{ "status": "failed", "reason": "all_providers_failed" }`. A telemetria do LangSmith é desligada explicitamente na inicialização (`LANGSMITH_TRACING=false`).
