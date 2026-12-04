# API

As rotas, os limites por IP, o registro de cada resposta e os eventos de segurança. O resumo está no [README](../README.md#api).

| Método | Rota | O que faz |
|---|---|---|
| GET | `/api/health` | Diz se a API está no ar e onde guarda os dados |
| GET | `/api/documents` | Os documentos que a Lina pode abrir (as pastas da mesa) |
| POST | `/api/ask` | Recebe `{ question, referenceDate? }` e devolve a resposta: `answered` com os trechos literais em `citations` (o principal primeiro) e `timeline` quando há data, `abstained` quando não está nos documentos ou eles divergem (com os dois lados em `conflict`), `refused` quando o pedido tenta contornar a regra. Traz `meta` (`origin`, `referenceDate`, `baseVersion`, `latencyMs` e `model` quando veio da IA) e `calculation` nas contas. O "não sei" que passa a pergunta para uma pessoa traz o atendimento registrado em `handoff`, com o protocolo |
| POST | `/api/feedback` | Recebe `{ answerId, value }` (`up` ou `down`), o joinha numa resposta, e responde `204` |
| POST | `/api/handoff` | Recebe `{ answerId, question }`, o "Falar com uma pessoa", e devolve `201 { protocol, createdAt }`. A mesma resposta devolve sempre o mesmo protocolo (`LINA-` e 6 letras e algarismos, sem 0, O, 1 e I) |
| POST | `/api/voice/transcribe?lang=pt` | Recebe o áudio da pergunta (`audio/webm`). Hoje responde `501`: nenhum serviço de voz está ligado |
| POST | `/api/voice/speak` | Recebe `{ text, lang }`. Hoje responde `501`, como a de cima |
| POST | `/api/dev/reset` | Volta aos dados iniciais da demo (desliga com `DEV_ROUTES=0`) |

Os formatos estão em [`packages/contract/src/types.ts`](../packages/contract/src/types.ts). Pedido inválido recebe `400` com o motivo, no formato de erro do contrato, `{ statusCode, message }`.

**Limite de perguntas.** Cada IP pode mandar 30 perguntas por minuto a `POST /api/ask` (janela deslizante, guardada na memória da API). A 31ª recebe `429` no formato de erro do contrato, `{ statusCode, message, retryAfter }`, com `retryAfter` em segundos. O chat mostra uma frase pedindo para esperar, e o placar do gabarito espera e tenta de novo em vez de contar erro. Com o limite padrão, o placar (32 perguntas) para perto do fim, com o aviso de pausa no balão da Lina, até as primeiras perguntas saírem da janela de um minuto. `ASK_RATE_LIMIT` no `.env` muda o limite, nunca para menos de 30; o `.env.example` já vem com 32, para o placar de 32 perguntas não parar no meio (o padrão do código continua 30). `TRUST_PROXY` diz quantos proxies ficam na frente da API (2 na máquina da demo: Caddy e nginx), para ela achar o IP de quem pergunta.

**Limite nas outras rotas.** Cada rota que grava ou chama serviço também tem um limite por IP e por minuto: `POST /api/feedback` (`FEEDBACK_RATE_LIMIT`, 60), `POST /api/handoff` (`HANDOFF_RATE_LIMIT`, 20), `POST` e `PATCH /api/items` (`ITEMS_RATE_LIMIT`, 30) e `POST /api/voice/*` (`VOICE_RATE_LIMIT`, 20). Passou dele, a resposta é `429` com `retryAfter`, no mesmo formato.

**Registro de cada resposta.** Cada resposta de `POST /api/ask` vira uma linha JSON no log da API (`"type":"answer"`) com id, tipo, origem (`rule`, `ai` ou `ai-fallback`), modelo de IA quando houver, itens citados, data de referência, versão da base (`baseVersion`, o SHA-256 do JSON canônico dos documentos), latência, IP truncado (IPv4 /24, IPv6 /48), motivo da decisão e o HMAC-SHA256 da pergunta normalizada (`questionHmac`). A pergunta em texto não é gravada. A chave do HMAC vem de `LOG_HASH_KEY`; sem ela, a API sorteia uma ao subir, e os hashes só se comparam dentro da mesma execução.

**Eventos de segurança.** A API registra (`"type":"security_event"`) 429, 400, 404, recusas por tentativa de manipulação e padrões suspeitos na URL, no corpo ou na pergunta: injeção de SQL, path traversal e caminhos de varredura como `/.env`, `/wp-login.php`, `/admin` e `/.git/`. Esses padrões só são registrados e o pedido segue normal, porque o banco usa consulta parametrizada e o motor não executa nada do que lê. Quando um IP passa de um limiar dentro da janela (`SECURITY_WINDOW_MS`, 60 s), sai um alerta (`"type":"security_alert"`): `scan` com muitos 404 (`SECURITY_SCAN_THRESHOLD`, 20), `brute_force` com muitos 400 e 429 somados (`SECURITY_BRUTE_FORCE_THRESHOLD`, 20) ou `injection` com muitos pedidos com SQL ou path traversal (`SECURITY_INJECTION_THRESHOLD`, 5). Para ver: `docker compose logs api | grep security_`. O bloqueio temporário do IP que gerou alerta (`SECURITY_BLOCK=1`, por `SECURITY_BLOCK_MS`, 10 minutos) vem desligado, porque numa sala muita gente sai pelo mesmo IP; só deve ser ligado com `TRUST_PROXY` certo.
