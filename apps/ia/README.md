# lina-ia (`apps/ia`)

Serviço Python (FastAPI + LangGraph) que entende a pergunta para a API. Ele escolhe os itens dos documentos, diz se a base cobre o assunto e tira os números da pergunta, cada um com o trecho literal de onde saiu. Ele nunca escreve resposta: a API confere tudo o que volta, faz as contas e monta o texto a partir dos documentos. Também reescreve em português claro o alerta de incidente que a API monta.

Só a API fala com este serviço, pela rede interna do Docker. As chaves dos provedores ficam só aqui.

## Como funciona

`POST /v1/understand` passa por um grafo LangGraph:

1. **Buscar.** Busca híbrida entre os `allowedIds` do pedido (os itens vigentes na data, que a API calcula):
   - BM25 com `bm25s`, sobre o texto e as palavras-chave de cada item, em minúsculas e sem acento;
   - embeddings com `fastembed` e `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, sobre o texto do item;
   - as duas listas se juntam por RRF (k = 60), e os 8 melhores viram candidatos, com as três pontuações em `retrieval`.

   Os vetores dos itens são calculados ao subir. Sem o modelo (`IA_EMBEDDINGS=off`, ou falha ao carregar), a busca segue só com BM25 e o log diz por quê. Sem nenhum candidato, o serviço responde `failed` sem chamar o modelo, e a API responde pelo motor de regras.
2. **Entender.** O modelo recebe a pergunta e os candidatos, com documento, versão, seção e texto de cada um, entre marcas com um código sorteado por chamada, marcados como dados. O prompt explica o JSON com exemplos curtos. `days` é o número de dias desde a aplicação; prazo perguntado como condição ("antes de 30 dias") não vira `days`.
3. **Conferir.** O JSON precisa seguir o contrato:
   - no máximo 5 itens, sem repetir, todos entre os candidatos;
   - cada número com o trecho da pergunta de onde saiu (até 200 caracteres), com o mesmo valor do operando;
   - o trecho é comparado como a API compara: sem acento, maiúscula nem espaço repetido;
   - número cujo trecho não está na pergunta, mas está literalmente num dos candidatos (o prazo de 30 dias do item, por exemplo), foi copiado do documento: sai da resposta, com a evidência dele, antes da conferência. Sem esse número, a API cita o item como ele é e não faz conta. Trecho que não está nem na pergunta nem num candidato reprova a resposta.

   Reprovado, uma nova tentativa com o motivo, dentro do prazo do pedido.

`POST /v1/incident` usa a mesma cadeia de provedores e o prazo do pedido. A reescrita volta nas três seções (`what`, `where`, `now`) e é recusada, com uma nova tentativa, se trouxer número, rede, URL ou comando que não estejam no pedido. A API confere de novo e, se recusar, usa o modelo fixo.

## Provedores

`IA_PROVIDERS` diz a ordem, como `groq:openai/gpt-oss-20b,cloudflare:@cf/openai/gpt-oss-20b,anthropic:claude-haiku-5-5`. Provedor sem modelo usa o padrão. Vazio, valem Groq e depois Cloudflare, cada um só se as chaves dele existirem. A Anthropic e o Ollama só entram quando aparecem em `IA_PROVIDERS`.

| Provedor | Cliente | Chaves | JSON |
|---|---|---|---|
| `groq` | `langchain-groq` | `GROQ_API_KEY` | `json_schema` estrito nos `openai/gpt-oss-*`; `json_object` nos outros |
| `cloudflare` | `langchain-openai`, no endpoint compatível com OpenAI da conta | `CF_ACCOUNT_ID`, `CF_API_TOKEN` | pedido no prompt e validado no código |
| `anthropic` | `langchain-anthropic` (SDK oficial) | `ANTHROPIC_API_KEY` | saída estruturada (`output_config.format`), esforço `low` |
| `ollama` | cliente próprio da API nativa (`/api/chat`, com `httpx`), em `OLLAMA_BASE_URL` | nenhuma | `format` com o esquema simples (campos opcionais e até 5 itens), sem raciocínio (`think: false`), temperatura 0 |

O `ollama` serve um modelo aberto numa máquina sua, como `ollama:qwen3:4b` ou `ollama:llama3.2:3b` (padrão: `qwen3:4b`). Baixe o modelo antes (`ollama pull qwen3:4b`). No Docker, o endereço padrão é `http://host.docker.internal:11434`, o Ollama da máquina que roda o Docker; fora dele, `http://localhost:11434`. Usa a API nativa porque o endpoint compatível com OpenAI não aplica o esquema antes do raciocínio do qwen3, que gasta os tokens pensando e devolve texto vazio. Recebe o esquema simples porque, com o estrito, que exige toda chave, os modelos pequenos preenchem a evidência de número que a pergunta não tem com trecho vazio. Sem GPU, cada pergunta leva mais que o prazo de 5 s da API (ver [`docs/IA.md`](../../docs/IA.md), "Medições"), e a pergunta cai no motor de regras: serve para usar e medir a IA sem chave e sem rede.

Cada provedor:
- tem um orçamento no processo, com pedidos por minuto e por dia e tokens por minuto;
- aceita no máximo 2 chamadas ao mesmo tempo;
- recebe só o prazo que sobra do pedido.

Os clientes não repetem chamadas sozinhos (`max_retries=0`). 429, erro 5xx, prazo estourado, orçamento vazio ou provedor ocupado passam para o próximo da cadeia, e cada tentativa vai para `meta.tried`. Se todos falharem, a resposta é `failed`, e a API responde pelo motor de regras. Quando a Groq recusa a resposta por não bater com o esquema estrito (400 `json_validate_failed`, por exemplo um campo vazio de `evidence` deixado de fora), o JSON gerado vem no erro e segue para a mesma conferência do código que qualquer resposta.

Orçamentos padrão:

| Provedor | Pedidos por minuto | Pedidos por dia | Tokens por minuto |
|---|---:|---:|---:|
| groq | 30 | 1000 | 8000 |
| cloudflare | 60 | 200 | sem limite |
| anthropic | 50 | sem limite | 50000 |
| ollama | sem limite | sem limite | sem limite |

Cada um muda por `IA_BUDGET_<PROVEDOR>`, como `IA_BUDGET_GROQ=rpm=30,rpd=1000,tpm=8000`; `0` desliga o limite. Os arquivos do Docker Compose repassam as três (`IA_BUDGET_GROQ`, `IA_BUDGET_CLOUDFLARE` e `IA_BUDGET_ANTHROPIC`).

As chaves só vêm do ambiente. O log leva o provedor, o status e a classe do erro, nunca a mensagem do erro nem a pergunta. A telemetria do LangSmith fica desligada.

## Como rodar

Pré-requisitos: `uv` e Python 3.12. Na primeira subida fora do Docker, o modelo de embeddings (~0,22 GB) é baixado para o cache do `fastembed`.

```bash
cd apps/ia
uv sync
uv run uvicorn --factory lina_ia.app:create_app --host 127.0.0.1 --port 8000 --reload
```

Com Docker Compose (perfil `ia`):

```bash
# Produção: o modelo de embeddings já vem dentro da imagem
COMPOSE_PROFILES=ia docker compose up -d --build

# Desenvolvimento com recarga automática (porta 127.0.0.1:8000); o modelo fica no volume do .venv
COMPOSE_PROFILES=ia docker compose -f docker-compose.dev.yml up
```

A imagem tem cerca de 1,1 GB (0,37 GB compactada), com o modelo de embeddings dentro. Fica saudável em cerca de 15 s, o tempo de carregar o modelo e calcular os vetores dos itens. Em repouso usa cerca de 680 MB de RAM sem provedor e 730 MB com os três; o pico medido depois de uma pergunta foi de 820 MB, perto do limite de 1 GB do compose.

Variáveis:

| Variável | Para quê |
|---|---|
| `IA_PROVIDERS` | ordem dos provedores (ver acima) |
| `GROQ_API_KEY`, `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `ANTHROPIC_API_KEY` | chaves |
| `OLLAMA_BASE_URL` | endereço do Ollama (padrão: `http://localhost:11434`; no compose, `http://host.docker.internal:11434`) |
| `IA_BUDGET_<PROVEDOR>` | orçamento de cada provedor (`IA_BUDGET_GROQ`, `IA_BUDGET_CLOUDFLARE`, `IA_BUDGET_ANTHROPIC` no compose) |
| `IA_EMBEDDINGS` | `off` deixa a busca só com BM25 |
| `IA_EMBEDDING_MODEL` | outro modelo do `fastembed` |
| `IA_EMBEDDING_THREADS` | threads do ONNX (1 na imagem) |
| `FASTEMBED_CACHE_PATH` | onde fica o modelo baixado |
| `IA_CORPUS_PATH` | o `corpus.json` (padrão: `apps/ia/data/corpus.json`) |

## Corpus e conjunto de avaliação

`data/corpus.json` e `data/eval-dev.json` saem da API, a partir dos documentos e do gabarito de `packages/contract`:

```bash
npm run corpus:export -w @app/api   # na raiz do repositório
```

O corpus traz todas as versões dos documentos, com vigência, e cada item com texto literal e palavras-chave. Ele não traz o resumo simples que a API mostra. `baseVersion` é o mesmo valor de `Answer.meta.baseVersion`: pedido com outra versão segue respondido, com aviso no log. O `npm test` da raiz falha se os arquivos versionados estiverem diferentes do que o export gera.

`eval-dev.json` traz as perguntas dos conjuntos de desenvolvimento (placar, relatório, variantes, polaridade e H01 a H25) e, para cada uma, o tipo esperado, a ação, os itens e o veredito quando o gabarito diz sim ou não.

## Medir

Busca: recall@1, @3 e @8 e MRR de BM25, denso e híbrido, cada pergunta buscando entre os itens vigentes na data dela. Conta como acerto qualquer item esperado, ou pergunta da FAQ que aponta para ele.

```bash
uv run python scripts/measure_retrieval.py
```

| 51 perguntas únicas com item a achar | recall@1 | recall@3 | recall@8 | MRR |
|---|---:|---:|---:|---:|
| BM25 | 88,2% (45) | 94,1% (48) | 98,0% (50) | 0,916 |
| Denso | 62,7% (32) | 76,5% (39) | 96,1% (49) | 0,726 |
| Híbrido | 80,4% (41) | 98,0% (50) | 100,0% (51) | 0,883 |

Nas 13 perguntas de H01 a H25 com item a achar (escritas sem olhar o código; H02 e H06 serviram para ajustar duas palavras-chave nos documentos), o recall@3 vai de 84,6% (BM25) para 92,3% (híbrido), e o recall@8 é de 100% (13/13) nos dois modos.

Comparativo de modelos: roda o `eval-dev.json` direto no grafo, sem a API, para cada modelo da lista. Mede JSON válido, item esperado entre os `items`, ação certa, veredito certo, latência p50 e p95, tokens e custo estimado. As taxas contam só as perguntas em que o modelo respondeu, com o intervalo de Wilson a 95% (a mesma conta do placar da API), no total de cada modelo e numa segunda tabela por conjunto; cota, prazo e provedor fora aparecem em "Sem resposta". O cabeçalho (e o `config` do JSON) registra o que muda o resultado: a versão inteira da base, o top-k e o embedder da busca, os prazos, o teto de tokens, a temperatura de cada modelo, um hash curto do prompt de sistema, a data e a configuração informada em `--label`. Quando a cota acaba, o comparativo espera ela voltar e repete a pergunta: com os 8 mil tokens por minuto da Groq, a conta dá cerca de 20 minutos por modelo no conjunto inteiro. Só roda com as chaves no ambiente; a saída (Markdown e JSON) vai para a pasta temporária do sistema.

```bash
uv run python scripts/bakeoff.py --models "groq:openai/gpt-oss-20b,cloudflare:@cf/openai/gpt-oss-20b"
uv run python scripts/bakeoff.py --sets heldout --prices precos.json --out /tmp/comparativo
uv run python scripts/bakeoff.py --models "groq:qwen/qwen3-32b" --label "qwen3-32b, busca só BM25"
```

Para medir modelos do OpenCode Go, passe `opencode:<modelo>` em `--models` com `OPENCODE_API_KEY` no ambiente. Esse provedor só vale no comparativo e é recusado em `IA_PROVIDERS`, porque os termos de uso do OpenCode Go não permitem usá-lo como backend de aplicação pública; os modelos rodam com a temperatura padrão de cada um. O cliente se identifica (`User-Agent: lina-comparativo/1.0`) e manda um `x-opencode-session` fixo por modelo, que a API do OpenCode Go exige.

Modelos com raciocínio podem passar dos 6 s do cliente HTTP e dos 1024 tokens de saída que o serviço usa. Só no comparativo, `--client-timeout-s` e `--max-output-tokens` mudam os dois (o padrão é o do serviço), junto com `--deadline-ms`, que é o prazo de cada pergunta:

```bash
uv run python scripts/bakeoff.py --models "opencode:kimi-k3" --deadline-ms 60000 --client-timeout-s 55 --max-output-tokens 8192
```

Os modelos do Ollama, sem GPU, também precisam de prazos maiores no comparativo:

```bash
uv run python scripts/bakeoff.py --models "ollama:qwen3:4b,ollama:llama3.2:3b" --deadline-ms 60000 --client-timeout-s 60 --delay-ms 0
```

Pergunta que fica sem resposta leva no JSON, em `provider_errors`, cada falha do provedor: a classe do erro e o status HTTP (nunca a mensagem), ou `finish_reason=length` quando o teto de tokens cortou a resposta. O Markdown soma essas falhas por modelo embaixo da tabela.

Preços por arquivo (`--prices`) ou por `IA_PRICES`, em US$ por milhão de tokens: `{"groq:openai/gpt-oss-20b": {"input": 0.1, "output": 0.5}}`. Modelo sem preço sai com custo "—".

## Testes e qualidade

```bash
cd apps/ia
uv run ruff check
uv run ruff format --check
uv run pytest
uv run python scripts/check_licenses.py
```

Os testes não usam rede: a busca usa um embedder falso, e os provedores, modelos de chat falsos. A checagem de licenças reprova copyleft e licença desconhecida, fora as exceções MPL-2.0 declaradas (`certifi`, `orjson`, `tqdm`). Quando o pacote só declara a licença no arquivo `License-File`, a checagem lê o arquivo.

Pelo compose de desenvolvimento:

```bash
docker compose -f docker-compose.dev.yml run --rm ia uv run pytest
```

## Contrato interno

O formato é o de `packages/contract/src/ia.ts` (`/v1/understand`) e `ia-incident.ts` (`/v1/incident`). Os modelos Pydantic são estritos: campo desconhecido no pedido dá HTTP 422. Os exemplos de `packages/contract/src/fixtures/ia/` passam nos dois lados.

- `GET /healthz`: `{ "ok": true }`.
- `POST /v1/understand`: pedido com `requestId`, `question`, `referenceDate`, `baseVersion`, `allowedIds`, `deadlineMs`, `attempt` e, na nova tentativa, `feedback`. A resposta traz `action`, `items`, `verdict`, `operands`, `evidence`, `retrieval` e `meta` (provedor, modelo, latência, tentativas e `tried`).
- `POST /v1/incident`: pedido com o resumo de segurança e o alerta do modelo fixo; a resposta traz as três seções reescritas e `meta`.
- Falha controlada, sempre com HTTP 200: `{ "status": "failed", "reason": "timeout" | "quota" | "invalid_json" | "all_providers_failed" }`.
