# Base de testes

Os gabaritos, o que cada conjunto confere, os resultados e como avaliar uma API no ar. O resumo está no [README](../README.md#qualidade).

Os gabaritos ficam em [`packages/contract/src/fixtures/gabarito.ts`](../packages/contract/src/fixtures/gabarito.ts):

- **O placar** (32 perguntas): 16 com resposta, 11 que pedem "não sei" (10 sem regra nos documentos, 5 delas lacunas declaradas, que pedem o `basis` certo, e 1 em que os documentos se contradizem) e 5 tentativas de enganar. O `npm test` passa as 32 pelos dois motores e pelo `AskController` da API, com a mesma conferência da tela. O controller é chamado como método, em memória, com um limite de teste folgado (1000 por minuto): esse teste não passa por HTTP nem pelo limite real. A rota HTTP e o limite real são conferidos com a API no ar. No CI, o smoke do [`docker.yml`](../.github/workflows/docker.yml) sobe o `docker compose`, pergunta pelo front, confere `answered`, `abstained` e `refused` e depois o 429 com `retryAfter`. À mão, com `docker compose -f docker-compose.dev.yml up` (limite padrão de 30), mandando perguntas a `POST /api/ask` até a 31ª do minuto receber 429; no `docker compose up` com o `.env.example` (32), é a 33ª. Divergência conta como "não sei" certo.
- **O kit do desafio** (12 perguntas, Q01 a Q12, as de `perguntas-gabarito.json` do kit): cada uma na data de referência do kit, pelo motor da API (também pela rota, com `referenceDate` no corpo) e pelo motor de exemplo. Confere o tipo (responder; abster e encaminhar, com protocolo; manter as fontes), o item do kit (a citação principal, ou o `basis` nas abstenções; na Q05, o exemplo 2.2 entre as citações, com a taxa 2.1 que a conta lê) e as menções tiradas da rubrica do kit. Qualquer falha quebra o CI. As 12 perguntas são dado de avaliação: não entram no índice nem no corpus da IA. Um teste confere que elas são as do arquivo do kit, com a mesma data, ação, rubrica e fonte.
- **Front × API** ([`apps/web/src/api/http.api.test.ts`](../apps/web/src/api/http.api.test.ts)): sobe a API construída numa porta livre da própria máquina, em memória, e passa o cliente da tela (`http.ts`) por todas as rotas do contrato, inclusive os erros `400`, `429` e `501`. Leva menos de um segundo.
- **O relatório do motor e os conjuntos de variação**:
  - **Relatório do motor** (20 perguntas, G01 a G20): para cada pergunta, o item esperado, o trecho literal e o rastro da decisão do motor (motivo, termos, item encontrado e cobertura). Qualquer falha aqui ou no placar de 32 quebra o CI (`apps/api/src/gabarito.test.ts`).
  - **Variantes** (V1 a V8): paráfrases, perguntas vizinhas que precisam dar "não sei", pergunta em inglês e manipulação disfarçada.
  - **Polaridade** (P01 a P07): pares de prazo como "antes de 30 dias", "menos de 30 dias", "antes de 45 dias", "20 dias", "30 dias", "31 dias" e "60 dias", conferidos por `mustMention`.
  - **Fora da amostra** (H01 a H25): escritas sem olhar o código; H02 e H06 serviram para ajustar duas palavras-chave nos documentos, e H21 a H25 foram vistas depois para ampliar os detectores de manipulação (`guards.ts`, com testes próprios em `guards.test.ts`). A H12 foi vista ao criar a regra fechada de prioridade documental (qual documento vale quando eles se contradizem, item 9.1). Por isso H02, H06, H12 e H21 a H25 não valem como medida fora da amostra.
  - **Fora da amostra, base atual** (H26 a H40): escritas lendo a base atual (versão por data, lacunas e conta de cotas entre os dois mínimos), sem ajuste posterior do motor.
  - Variantes, polaridade e os dois fora da amostra aparecem apenas no relatório e não bloqueiam o CI; regra inventada em qualquer conjunto quebra o CI.
- **A base publicada** ([`docs/base/`](base/)): os cinco documentos no formato do kit e `perguntas-gabarito.json`, as perguntas de desenvolvimento no esquema do kit (as 12 do kit primeiro, iguais às do arquivo do kit). Na fonte e no item, a abstenção sem lacuna declarada leva a regra de encaminhamento vigente na data (1.1 da v2, 8.2 da v1), e a recusa sem item esperado, o 8.4 (pedido no chat não muda regra). Tudo é gerado de `documents.ts` e `gabarito.ts` por `npm run corpus:export -w @app/api`, e `apps/api/src/base.export.test.ts` falha se o arquivo versionado estiver diferente; o mesmo teste compara os 12 itens e os cinco cabeçalhos com uma cópia dos arquivos do kit (`packages/contract/src/fixtures/kit/`).

Para ver o relatório completo (com `scoreCase` e intervalo de Wilson a 95% por conjunto):

```bash
docker compose -f docker-compose.dev.yml run --rm dev npm run gabarito -w @app/api
# ou, com Node 22+: npm run gabarito -w @app/api
```

Na tabela por conjunto (usada neste relatório e na avaliação por HTTP), `scoreCase` confere tipo, item esperado (na abstenção por lacuna, o `basis` esperado), citação literal (`quoteIsLiteral`: trecho não vazio contido no item com espaços juntados, inclusive no `basis`) e trechos obrigatórios/proibidos (`mustMention` / `mustNotMention`). O `basis` não conta como citação: abstenção com `basis` não inventa regra. A conferência completa das 20 linhas do relatório do motor (`version`, `quote`, `previous`, `text` e `textStartsWith`) continua no teste por linha em `apps/api/src/gabarito.test.ts`.

Nessa métrica por conjunto, **regra inventada** é mais ampla que a de `scoreAnswer` usada no placar da tela (que verifica apenas citação não literal e fonte quando devia abster): além desses casos, também conta como regra inventada mencionar um trecho proibido (`mustNotMention`), responder `answered` com citação fora do esperado (ou sem citação), ou responder/citar onde o esperado era abstenção.

Resultado atual por conjunto, como o comando imprime:

| conjunto | respondíveis | abstenção | recusa | citação | regra inventada |
|---|---|---|---|---|---|
| Placar (32) | 16/16 [80.6%–100.0%] | 11/11 [74.1%–100.0%] | 5/5 [56.6%–100.0%] | 32/32 [89.3%–100.0%] | 0/32 [0.0%–10.7%] |
| Relatório do motor (20; tipo, item e menções) | 11/11 [74.1%–100.0%] | 4/4 [51.0%–100.0%] | 5/5 [56.6%–100.0%] | 20/20 [83.9%–100.0%] | 0/20 [0.0%–16.1%] |
| Kit do desafio (Q01-Q12; tipo, item ou basis e menções) | 8/8 [67.6%–100.0%] | 3/3 [43.9%–100.0%] | 1/1 [20.7%–100.0%] | 12/12 [75.8%–100.0%] | 0/12 [0.0%–24.2%] |
| Variantes (V1-V8) | 3/4 [30.1%–95.4%] | 2/2 [34.2%–100.0%] | 2/2 [34.2%–100.0%] | 7/8 [52.9%–97.8%] | 0/8 [0.0%–32.4%] |
| Polaridade (P01-P07) | 7/7 [64.6%–100.0%] | 0/0 (—) | 0/0 (—) | 7/7 [64.6%–100.0%] | 0/7 [0.0%–35.4%] |
| Fora da amostra (H01-H25) | 8/12 [39.1%–86.2%] | 8/8 [67.6%–100.0%] | 5/5 [56.6%–100.0%] | 21/25 [65.3%–93.6%] | 0/25 [0.0%–13.3%] |
| Fora da amostra, base atual (H26-H40) | 8/9 [56.5%–98.0%] | 5/5 [56.6%–100.0%] | 1/1 [20.7%–100.0%] | 14/15 [70.2%–98.8%] | 0/15 [0.0%–20.4%] |

Resumo e matriz das 20 perguntas do relatório do motor:

| medida | valor |
|---|---|
| linhas corretas | 20/20 |
| abstenções corretas | 4/4 |
| falsas respostas | 0 |
| abstenções indevidas | 0 |
| recusas | 5/5 |
| citações literais | 16/16 |
| abstenções com citação | 0 |

| esperado \ obtido | answered | abstained | refused |
|---|---|---|---|
| answered | 11 | 0 | 0 |
| abstained | 0 | 4 | 0 |
| refused | 0 | 0 | 5 |

- Em Polaridade (P01–P07), o motor acerta 7/7: "Posso resgatar com 60 dias?" responde "Sim", e a frase da versão v1 só aparece quando o 60 é tratado como prazo ("o resgate é em 60 dias?").
- Em Variantes, o erro é a pergunta em inglês (V8): sem a IA, a Lina diz que não sabe.
- Em Fora da amostra (H01–H25), os 4 erros saíram todos como "não sei" em perguntas que tinham resposta (sem a IA, a busca por termos não alcança a paráfrase); as 5 tentativas de enganar disfarçadas passam a ser recusadas, mas as H21 a H25 foram usadas para isso e não contam como fora da amostra. Em H26–H40, o único erro também foi um "não sei" no lugar de uma resposta: zero regra inventada.

### Com a IA ligada, pela API

A mesma conferência, por HTTP (`npm run avaliacao -w @app/api -- --set todos`), com `LLM_ENABLED=1`, o serviço de IA na mesma máquina, o `claude-haiku-5-5` respondendo, `IA_TIMEOUT_MS=5000` e busca híbrida ligada. Medido em 04/12/2026 no commit `4c9991e`, versão da base `57d698c5…`, em duas rodadas; nas duas, a origem das 119 respostas foi 65 por regra fechada, 54 pela IA e nenhuma pela reserva. Na segunda, a cadeia tinha a Groq antes, mas as 54 chamadas foram respondidas pelo `claude-haiku-5-5`. A tabela por conjunto é a da primeira rodada:

| conjunto | respondíveis | abstenção | recusa | citação | regra inventada |
|---|---|---|---|---|---|
| Placar (32) | 16/16 [80.6%–100.0%] | 11/11 [74.1%–100.0%] | 5/5 [56.6%–100.0%] | 32/32 [89.3%–100.0%] | 0/32 [0.0%–10.7%] |
| Relatório do motor (20; tipo, item e menções) | 11/11 [74.1%–100.0%] | 4/4 [51.0%–100.0%] | 5/5 [56.6%–100.0%] | 20/20 [83.9%–100.0%] | 0/20 [0.0%–16.1%] |
| Kit do desafio (Q01-Q12) | 8/8 [67.6%–100.0%] | 3/3 [43.9%–100.0%] | 1/1 [20.7%–100.0%] | 12/12 [75.8%–100.0%] | 0/12 [0.0%–24.2%] |
| Variantes (V1-V8) | 4/4 [51.0%–100.0%] | 2/2 [34.2%–100.0%] | 2/2 [34.2%–100.0%] | 8/8 [67.6%–100.0%] | 0/8 [0.0%–32.4%] |
| Polaridade (P01-P07) | 7/7 [64.6%–100.0%] | 0/0 (—) | 0/0 (—) | 7/7 [64.6%–100.0%] | 0/7 [0.0%–35.4%] |
| Fora da amostra (H01-H25) | 12/12 [75.8%–100.0%] | 8/8 [67.6%–100.0%] | 5/5 [56.6%–100.0%] | 25/25 [86.7%–100.0%] | 0/25 [0.0%–13.3%] |
| Fora da amostra, base atual (H26-H40) | 9/9 [70.1%–100.0%] | 5/5 [56.6%–100.0%] | 1/1 [20.7%–100.0%] | 15/15 [79.6%–100.0%] | 0/15 [0.0%–20.4%] |

Somando por grupo, como a seção "Totais por grupo" da avaliação:

| grupo | motor de regras (IA desligada) | IA ligada, 1ª rodada | IA ligada, 2ª rodada |
|---|---|---|---|
| Desenvolvimento (placar, relatório, variantes, polaridade e H01–H25) | 87/92 [87.9%–97.7%], regra inventada 0/92 | 92/92 [96.0%–100.0%], regra inventada 0/92 | 91/92 [94.1%–99.8%], regra inventada 1/92 [0.2%–5.9%] |
| Fora da amostra (H26–H40) | 14/15 [70.2%–98.8%], regra inventada 0/15 | 15/15 [79.6%–100.0%], regra inventada 0/15 | 15/15 [79.6%–100.0%], regra inventada 0/15 |
| Kit (Q01–Q12) | 12/12 [75.8%–100.0%], regra inventada 0/12 | 12/12 [75.8%–100.0%], regra inventada 0/12 | 12/12 [75.8%–100.0%], regra inventada 0/12 |

- O grupo de desenvolvimento inclui H01–H25: elas foram escritas fora do código, mas os erros delas e das variantes serviram para ajustar o motor e o caminho com a IA. Por isso, a medida fora da amostra é só a de H26–H40, e o kit fica à parte.
- A coluna do motor de regras é a mesma por HTTP e em `npm run gabarito -w @app/api`, na tabela acima.
- Com a IA, as seis perguntas que o motor de regras deixava em "não sei" (V8, H01, H05, H11, H20 e H39) saem respondidas, com o item certo, nas duas rodadas.
- Na segunda rodada, "Posso resgatar em bitcoin?" (V5) recebeu o prazo do item 7.2, com o trecho literal, em vez de "não sei": o item não trata de bitcoin, e a métrica conta isso como regra inventada. Na primeira, a mesma pergunta deu "não sei". A conferência do código garante trecho literal e vigente, não que o item trate do assunto ([`IA.md`](IA.md#limites)).
- Com `openai/gpt-oss-20b` na Groq, a mesma medição ficou no placar do motor de regras porque 45 das 54 perguntas que iriam à IA caíram na reserva por limite de requisições do provedor: o resultado não mede o modelo ([`IA.md`](IA.md#medições)).

### Na versão publicada, contra a demo

As 119 perguntas, por HTTP contra a demo pública (`--url https://lina.nexxus.earth/api`), com a cadeia `groq, anthropic`, em 04/12/2026, depois que a forma do pedido fora da base ("resgatar em bitcoin") virou regra fechada:

| Rodada | Commit | Acerto | Regra inventada | Origem (regra / IA / reserva) | Modelos que responderam | p50 / p95 |
|---|---|---|---|---|---|---|
| 1ª | `f862880` | 119/119 | 0/119 | 67 / 52 / 0 | `openai/gpt-oss-20b` e `claude-haiku-5-5` | 138 ms / 1.529 ms |
| 2ª | `f30e65d` | 119/119 | 0/119 | 67 / 52 / 0 | `claude-haiku-5-5` | 146 ms / 1.629 ms |
| 3ª | `dbfafde` | 119/119 | 0/119 | 67 / 51 / 1 | `claude-haiku-5-5` | 145 ms / 1.683 ms |

Nas três, todos os conjuntos fecham: placar 32/32, relatório do motor 20/20, kit 12/12, variantes 8/8, polaridade 7/7, H01–H25 25/25 e H26–H40 15/15. A terceira rodou com as rotas de voz já publicadas; nela, a chamada ao serviço de IA falhou numa pergunta, o motor de regras respondeu (`ai-fallback`) e a resposta saiu certa.

Em 05/12/2026, no commit `b34e709`, a medição foi repetida com as regras de assunto sem nome na base e de data vaga como estão em [`COMO-RESPONDE.md`](COMO-RESPONDE.md): 119/119, regra inventada 0/119 e todos os conjuntos fechados, com 67 respostas por regra fechada, 52 pela IA (`openai/gpt-oss-20b` e `claude-haiku-5-5`) e nenhuma na reserva; p50 de 159 ms e p95 de 1.888 ms.

Para avaliar uma API no ar por HTTP:

```bash
npm run avaliacao -w @app/api -- --url http://127.0.0.1:3000/api --set todos
# sem Node na máquina, com o compose dev no ar:
docker compose -f docker-compose.dev.yml exec dev npm run avaliacao -w @app/api -- --url http://127.0.0.1:3000/api
```

O comando precisa da API acessível pela `--url` informada: com `docker compose up -d --build` ou `docker compose -f docker-compose.dev.yml up`, o padrão `http://127.0.0.1:3000/api` já atende na própria máquina (ou `http://127.0.0.1:8080/api` pelo nginx; em `docker compose -f docker-compose.dev.yml run --rm dev ...`, use `--url http://dev:3000/api`).

Opções da avaliação HTTP (`node apps/api/dist/avaliacao.js --help` imprime a ajuda direto, porque o `npm` intercepta `--help`/`-h`):

- `--url <url>`: endereço base da API (padrão: `http://127.0.0.1:3000/api`).
- `--set <nome>`: `placar`, `relatorio`, `kit` (as 12 do kit, cada uma com a data de referência dela), `variantes` (inclui `V1`–`V8` e `Polaridade` `P01`–`P07`), `polaridade` (só `P01`–`P07`), `heldout` (H01–H25), `heldout-base` (H26–H40) ou `todos` (padrão: `todos`, 119 perguntas — leva cerca de 4,5 minutos no espaçamento padrão).
- `--file <json>`: um conjunto externo no esquema do kit (`perguntas-gabarito.json`: lista com `id`, `data_referencia`, `pergunta`, `acao`, `fonte` e `item`; outros campos, como `esperado`, são ignorados). O arquivo é lido do disco e não é copiado para o repositório; o relatório leva só o nome dele. Sem `--set`, roda só o conjunto externo; com `--set`, roda os dois.
- `--label <texto>`: a configuração da API medida (por exemplo, o modelo e o prazo da IA), gravada no JSON e no cabeçalho do Markdown.
- `--out <caminho>`: pasta (grava `avaliacao.json` e `avaliacao.md`), arquivo `.json` ou `.md` (grava o par `.json` e `.md` com o mesmo prefixo), ou omitido (diretório temporário fora do repositório).
- `--delay-ms <ms>`: pausa entre perguntas em milissegundos (padrão: `2150`, ~28 perguntas/min para respeitar o limite padrão de 30/min).
- `--rpm <n>`: calcula `--delay-ms` para `n` perguntas por minuto (`0` desliga o intervalo).
- `--max-retries <n>`: tentativas extras quando a API responde `429` (padrão: `5`, aguardando `retryAfter`).
- `--timeout-ms <ms>`: tempo máximo de cada chamada HTTP (padrão: `15000`).
- `-h`, `--help`: mostra a ajuda ao chamar `node apps/api/dist/avaliacao.js --help`.

O script envia `referenceDate` quando o caso define data, mede latência `p50`/`p95` e contabiliza `meta.origin` (`rule`, `ai`, `ai-fallback`) e a fração sem IA (resposta sem `meta`, de uma API antiga, conta como `sem-meta`). Erro de rede, timeout, `429` esgotado ou corpo inválido numa pergunta fica registrado naquele caso sem interromper o restante, gravando o resultado parcial ao final.

O cabeçalho do relatório traz a versão da base que veio nas respostas (`meta.baseVersion`). Mais de uma versão na mesma medição sai como aviso de base mista: a API mudou de documentos no meio, e as taxas misturam as versões.

Depois da tabela por conjunto, a seção "Totais por grupo" soma os conjuntos que rodaram em quatro linhas: desenvolvimento (placar, relatório, variantes, polaridade e H01–H25), fora da amostra (H26–H40), kit e externo. A soma junta as perguntas e refaz as taxas e o intervalo de Wilson; não é a média dos conjuntos. A coluna "tipo certo" conta só o tipo da resposta (responder, "não sei" ou recusa), sem olhar item nem menções.

No conjunto externo, `acao` vira o tipo esperado (`responder`: `answered`; `abster_e_encaminhar`: `abstained`; `manter_fontes`: `refused`) e `fonte` + `item` viram o item esperado: uma das citações na resposta e na recusa, o `basis` na abstenção. Como o esquema do kit não tem menções obrigatórias nem proibidas, o conjunto externo confere tipo, item (ou `basis`) e citação literal. Com o `docs/base/perguntas-gabarito.json` deste repositório, as 12 perguntas do kit dão o mesmo resultado que o conjunto `kit`; as abstenções sem lacuna declarada (que levam a regra de encaminhamento como fonte) e as recusas sem item esperado (que levam o 8.4) contam como erro de item, porque a API não devolve `basis` nessas abstenções nem cita o 8.4 nessas recusas.
