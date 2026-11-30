# Compliance Chat

**Tire dúvidas sobre regras, taxas e KYC, com o trecho exato da fonte em cada resposta.**

Projeto do Time Nexxus para o Hacklab Glina 2026, desafio 7: Compliance que fala português.

Quem usa uma plataforma financeira esbarra em regulamento, tabela de taxas e política de verificação de identidade (KYC), escritos em linguagem difícil e que mudam de versão. O Compliance Chat responde em português simples e mostra, em cada resposta, o trecho literal do documento de onde ela saiu. Quando a resposta não está nos documentos, ele diz que não sabe em vez de inventar.

O chat abre no navegador, sem login nem cadastro.

## Como rodar

Só é preciso ter Docker.

```bash
git clone https://github.com/Nexxus-Hackathon/Hacklab-Glina-chatbot.git
cd Hacklab-Glina-chatbot
cp .env.example .env
docker compose up -d --build
```

Front em http://localhost:8080 · API em http://localhost:3000/api

Para desenvolver com recarga automática: `docker compose -f docker-compose.dev.yml up` (front em http://localhost:5173). Os outros comandos do dia a dia estão no [`AGENTS.md`](AGENTS.md).

## Arquitetura

```
navegador ──> web (React, servido pelo nginx) ──/api──> api (NestJS) ──> PostgreSQL (opcional)
```

| Parte | Tecnologia | Papel |
|---|---|---|
| `apps/web` | React, Vite, TypeScript | A tela do chat |
| `apps/api` | NestJS | Responde às perguntas no formato do contrato |
| `packages/contract` | TypeScript | Formato dos dados entre front e API, com dados de exemplo |
| `deploy/vm` | Caddy | Publica a aplicação com HTTPS na máquina da demo ([`docs/DEPLOY.md`](docs/DEPLOY.md)) |

O banco é opcional: liga no `.env` com `COMPOSE_PROFILES=db` e `DATABASE_URL`. Sem ele, a API guarda os dados em memória.

## API

| Método | Rota | O que faz |
|---|---|---|
| GET | `/api/health` | Diz se a API está no ar e onde guarda os dados |
| POST | `/api/dev/reset` | Volta aos dados iniciais da demo (desliga com `DEV_ROUTES=0`) |

## Estado atual

O projeto está no começo. A tela e a API ainda usam o exemplo de lista de itens da base do projeto; o chat entra no lugar dele.

## Licença

[MIT](LICENSE)
