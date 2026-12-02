# Compliance Chat

**Tire dúvidas sobre regras, taxas e KYC, com o trecho exato da fonte em cada resposta.**

Projeto do Time Nexxus para o Hacklab Glina 2026, desafio 7: Compliance que fala português.

Quem usa uma plataforma financeira esbarra em regulamento, tabela de taxas e política de verificação de identidade (KYC), escritos em linguagem difícil e que mudam de versão. O Compliance Chat responde em português simples e mostra, em cada resposta, o trecho literal do documento de onde ela saiu. Quando a resposta não está nos documentos, ele diz que não sabe em vez de inventar.

O chat abre no navegador, sem login nem cadastro. Quem responde é a Lina:

- **Na web, a mesa.** Cada resposta é um documento aberto na mesa, com o trecho grifado, o carimbo de versão vigente e, quando a regra mudou, a versão antiga arquivada. As perguntas anteriores ficam empilhadas no pé da mesa.
- **No celular e dentro de um iframe, a conversa.** A folha do documento vem dentro de cada resposta.
- **"Tente me enganar".** Pedidos para ignorar a regra, usar a versão antiga ou "liberar como gerente" são recusados com o trecho vigente, e um placar conta as tentativas.
- **A Lina reage.** Ela sorri com o mouse por cima, ri, fica tonta ou se irrita com cliques seguidos, fica âmbar quando não sabe e vermelha quando tentam enganá-la.

| Web | Celular |
|---|---|
| ![A mesa da Lina na web, com o Regulamento aberto e o item 7.2 grifado](docs/capturas/mesa.png) | ![A conversa no celular, recusando um pedido para ignorar as regras](docs/capturas/conversa.png) |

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
| GET | `/api/documents` | Os documentos que a Lina pode abrir (as pastas da mesa) |
| POST | `/api/ask` | Recebe `{ question }` e devolve a resposta: `answered` com o trecho literal, `abstained` quando não está nos documentos, `refused` quando o pedido tenta contornar a regra |
| POST | `/api/dev/reset` | Volta aos dados iniciais da demo (desliga com `DEV_ROUTES=0`) |

Os formatos estão em [`packages/contract/src/types.ts`](packages/contract/src/types.ts).

## Limitações

- A API ainda não responde `/api/documents` nem `/api/ask`. O front usa o exemplo do navegador (`VITE_API_MODE=mock` no `.env`), com 5 documentos fictícios e as respostas reconhecidas por palavra-chave. Com `VITE_API_MODE=http`, a tela mostra que não conseguiu abrir os documentos.
- O joinha e o "Falar com uma pessoa" mudam só na tela: ainda não são registrados.
- Os documentos e as respostas estão só em português. A interface também está em inglês.

## Licença

[MIT](LICENSE)
