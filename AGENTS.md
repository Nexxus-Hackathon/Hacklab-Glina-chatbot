# Compliance Chat (nome provisório)

Chat web em português que responde dúvidas sobre regulamento, taxas e política KYC de uma plataforma financeira. Cada resposta traz o trecho literal da fonte, e quando a resposta não está nos documentos o chat diz que não sabe.

Este repositório é público. Aqui fica só o que descreve o projeto e ensina a trabalhar no código. Pendências, quem faz o quê, prazos, pitch e anotações do time ficam na pasta `interno/`, que é outro repositório (privado) e não é versionada aqui: ver Material do time.

## Como rodar

Só é preciso ter Docker. Nada de Node na máquina.

```bash
cp .env.example .env                              # uma vez
docker compose up -d --build                      # sobe tudo: front em :8080, API em :3000/api
docker compose -f docker-compose.dev.yml up       # desenvolvimento com recarga automática: front em :5173, API em :3000/api
docker compose -f docker-compose.dev.yml run --rm dev npm run typecheck
docker compose -f docker-compose.dev.yml run --rm dev npm test     # testes do front e da API
docker compose -f docker-compose.dev.yml run --rm ia uv run pytest # testes do serviço de IA (Python)
docker compose logs -f api                        # ver o que a API está fazendo
docker compose down                               # derruba tudo
```

Configuração fica no `.env` da raiz; o modelo é `.env.example`. Mudou o `.env`, rode `docker compose up -d --build` de novo.

O banco é opcional e liga no `.env`: `db` em `COMPOSE_PROFILES` e o endereço em `DATABASE_URL`. Sem ele, a API guarda os dados em memória. `GET /api/health` diz qual dos dois está valendo.

A IA também é opcional: `ia` em `COMPOSE_PROFILES` sobe o serviço Python, e `LLM_ENABLED=1` faz a API chamá-lo (`IA_URL`, vazio = `http://ia:8000`; `IA_TIMEOUT_MS`, até 5000). Desligada ou fora do ar, a API responde pelo motor de regras. As chaves dos provedores só são repassadas ao serviço `ia`.

A voz também é opcional: `VITE_VOICE_MODE=api` e `ELEVENLABS_API_KEY` (mais `ELEVENLABS_VOICE_ID`, a voz que lê) ligam o "Ouvir" e o microfone pelo ElevenLabs. Essa chave só é repassada ao serviço `api`.

Quem tiver Node 22+ também pode rodar direto: `npm install`, depois `npm run dev` (front e API), `npm run dev:mock` (só o front, com dados de exemplo), `npm run typecheck`, `npm test`.

Antes de dizer que uma mudança está pronta: conferir tipos, rodar os testes e abrir a tela para ver.

## Estrutura

```
packages/contract   Formato dos dados (types.ts), validação (validate.ts), o texto que o "Ouvir" lê (speech.ts), contrato interno com o serviço de IA (ia.ts), documentos fictícios, lacunas e gabaritos (fixtures/, com a cópia dos arquivos do kit do desafio em fixtures/kit/ só para os testes), o motor da API (engine/: vigência por data e busca BM25 em corpus.ts, decisão e regras fechadas em answer.ts, conferência da IA em finish.ts, números da pergunta em operands.ts, conta de dias em days.ts, conta de cotas em quota.ts, lacunas em gaps.ts, detectores e divergências), a versão da base (base-version.ts), o motor de exemplo do navegador (engine.ts, dates.ts) e o placar do gabarito (gabarito.ts)
apps/api            NestJS. Responde no formato do contrato, com limite de perguntas por IP (rate-limit.ts). O motor do /ask com ou sem IA em ia/ (engine.ts, cliente HTTP, IA de mentira dos testes e circuit breaker). Joinha e atendimento em memória (support.ts). Voz pelo ElevenLabs, opcional (voice.ts). Dados em memória ou no PostgreSQL (items.store.ts)
apps/ia             Python (FastAPI + LangGraph), opcional. Busca híbrida (BM25 e embeddings) no corpus exportado pela API (data/corpus.json), entende a pergunta (itens, cobertura e números) para a API conferir e reescreve o alerta de incidente (/v1/incident); não escreve resposta. Ver apps/ia/README.md
apps/web            React + Vite + TypeScript. O front
deploy/vm/          Caddyfile e script de deploy da máquina que serve a demo pública. Ver docs/DEPLOY.md
docs/               O detalhe que o README resume (COMO-RESPONDE.md, DOCUMENTOS.md, API.md, TESTES.md), o deploy, as capturas de tela do README e a base publicada (docs/base/, gerada: não editar à mão)
.agents/skills/     Skills do time no formato SKILL.md, lidas por Codex, Antigravity e outros agentes
.claude/skills/     Uma entrada por skill de .agents/skills/, só para o Claude Code achá-la
.github/workflows/  CI rápido em todo PR (tipos, testes e build), Docker só quando a infra muda, e deploy por SSH
interno/            Material do time. Outro repositório, fora do git deste: pode não existir na sua máquina
```

Dentro de `apps/web/src`:

- `api/` é o único lugar que busca dados. `index.ts` escolhe entre `mock.ts` (exemplo no navegador) e `http.ts` (API), e diz de onde vem a voz (`VOICE_MODE`, de `VITE_VOICE_MODE`).
- `i18n/` tem os textos da interface: `pt.ts` (forma de referência) e `en.ts`. `useI18n()` devolve os textos (`t`), o idioma e como trocá-lo. `widget.ts` tem só os textos do botão do widget.
- `components/` tem as telas: `DeskView.tsx` (a mesa, a partir de 900 px), `ChatView.tsx` (a conversa, no celular e no iframe), `Lina.tsx` (a personagem, em qualquer tamanho), `LinaMesh.tsx` (a Lina da mesa em malha, WebGL), `LinaScene.tsx` (o que ela faz na mesa em cada resposta), `Papers.tsx` (pastas, folhas, linha do tempo, pasta vazia com os trechos do conflito), `Proof.tsx` (a prova em texto: fontes por escrito, a conta e o rastro com data de referência, versão da base e origem), `Controls.tsx` (campo com microfone, pílulas, "Ouvir", "Copiar com a fonte", joinha), `CompliancePanel.tsx` (o painel do compliance, por cima da página: o resumo de `GET /insights` numa barra, a fila do que falta nos documentos e as contagens por motivo), `Footer.tsx` (o rodapé da mesa e, na conversa, que não tem rodapé, o menu dos três pontinhos do cabeçalho: placar, "Colocar no seu site", idioma, estado da API e o aviso de cenário fictício), `GabaritoPanel.tsx` (o placar), `HistoryPanel.tsx` (a barra das perguntas anteriores, à direita da mesa: juntas por conversa, com a conversa aberta marcada e o "Nova conversa"), `DocumentPanel.tsx` (o documento inteiro para leitura, por `GET /documents/:id`: abre por uma pasta da mesa ou por "Ver no documento inteiro" numa folha, com o item citado grifado), `EmbedPanel.tsx` ("Colocar no seu site": na mesa abre por cima da página inteira, com o código de um lado e a prévia do widget do outro) e `Splash.tsx` (a abertura).
- `hooks/` tem o estado da tela: a conversa (`useConversation.ts`, que manda cada pergunta por `api.ask` com `useMutation` e guarda as conversas da visita: a pergunta entra na conversa aberta), o gabarito, a voz (`useVoice.ts`: microfone e "Ouvir"), os cliques na Lina, o olhar dela e o tamanho da tela.
- `lib/` tem as funções puras (formatação, humor e falas da Lina, layout, conversas da visita, gabarito, voz, widget), cada uma com teste.
- `App.tsx` escolhe a tela pelo tamanho da janela e faz a pergunta que vier pronta no link (`?q=`, lida por `pageParams`, em `lib/widget.ts`).
- `widget/embed.ts` é o `widget.js` que outros sites colam. Roda na página de outra pessoa: sem React, sem export e tudo dentro de um Shadow DOM.

## Dado novo, do contrato à tela

1. O formato em `packages/contract/src/types.ts`; se há corpo de pedido, a validação em `validate.ts`; dados de exemplo em `fixtures/`.
2. A rota em `apps/api/src/controllers.ts`, respondendo nesse formato.
3. A função em `apps/web/src/api/index.ts` (interface), `mock.ts` (exemplo) e `http.ts` (chamada real).
4. A tela usa `api.<função>` com `useQuery` ou `useMutation`.

Os passos 2 e 3 andam em paralelo, por pessoas diferentes: é para isso que o contrato existe.

## Especificação antes do código

Funcionalidade nova, ou mudança no que a tela mostra ou no contrato, começa por uma spec curta. A spec fica no material do time, em `specs/<nome>.md` na pasta do evento em andamento, e não vem para este repositório: aqui ela aparece como contrato e testes. Correção que não muda comportamento nem contrato não precisa de spec.

1. A skill `especificar` escreve o rascunho a partir do pedido ou do item das pendências do time. Alguém do time aprova antes de qualquer código.
2. O contrato da spec entra primeiro (passo 1 de "Dado novo"), de preferência num PR próprio, para front e API seguirem em paralelo.
3. Cada cenário de Comportamento vira pelo menos um teste, com o nome do cenário.
4. Mudou o comportamento depois: a spec muda no material do time, e os testes mudam no mesmo PR do código.

## Material do time

O time guarda pendências, notas do evento e o roteiro da demo no repositório privado `hackathons-interno`, clonado na pasta `interno/` (ignorada pelo git daqui). Quem é do time clona uma vez, de dentro desta pasta:

```bash
git clone https://github.com/Nexxus-Hackathon/hackathons-interno.git interno
```

- Se `interno/` existir, leia o `AGENTS.md` de lá antes de começar: ele diz onde estão as pendências e as notas do evento em andamento.
- Em sessão de agente na nuvem a pasta `interno/` não existe: o repositório privado, quando foi adicionado à sessão, fica ao lado deste, em `../hackathons-interno`. Procure lá e leia o `AGENTS.md` dele.
- Se não estiver em nenhum dos dois lugares, trabalhe só com o que está neste repositório e avise que não viu as pendências do time.
- A busca de arquivos ignora `interno/`, porque a pasta está no `.gitignore`: abra os arquivos de lá pelo caminho.
- Nada de `interno/` é copiado para cá: nem para código, comentários e documentos, nem para mensagens de commit e descrições de pull request.

## O que este repositório mostra

Quem avalia o projeto lê o código, os documentos, os commits, os pull requests e as issues.

- O `README.md` é a porta de entrada: o que o projeto faz, como testar, como rodar e um resumo de cada parte, com link para o detalhe em `docs/`. Mudou o comportamento do motor, a base, uma rota ou um resultado do gabarito: atualize o documento de `docs/` e, se o resumo do README mudar, o README. Mudou a tela: refaça a captura em `docs/capturas/`.
- Documentos daqui descrevem o projeto como ele é: o que faz, como rodar, arquitetura, origem dos dados. Limitações entram em uma seção curta do `README.md`, como fato, sem a história de como se chegou nelas.
- Comentário de código explica o que o código faz e por quê. Não registra tentativa que deu errado, número antigo nem discussão.
- Mensagem de commit e descrição de pull request dizem o que mudou e como conferir.
- Lista de pendências, plano B, respostas para a arguição e anotação de dificuldade vão para `interno/`.
- O CI recusa arquivo interno versionado aqui (`ci.yml`, passo "Nada interno no repositório").

## Convenções

- Código, nomes de campos e de arquivos em inglês; comentários em português. Texto de interface em português e inglês (`i18n/`), frases diretas.
- TypeScript estrito. Sem `any`.
- Dados do servidor via TanStack Query (`useQuery`, `useMutation`). Estado de tela com `useState`.
- CSS puro em `styles.css`, classes no estilo `bloco__elemento--variação`, cores e medidas nas variáveis do topo. Não adicionar biblioteca de componentes sem combinar com o time.
- Função pura nova em `lib/` ganha teste em `*.test.ts`. Rota nova ganha teste em `apps/api/src/*.test.ts`.
- Teste do CI roda em segundos, sem rede, banco nem navegador. O CI de PR leva cerca de um minuto e precisa continuar assim; o que for lento fica fora dele (como `docker.yml`, que só roda quando a infra muda).
- Rota nova também entra em `apps/web/src/api/http.api.test.ts`, que passa o cliente da tela pela API de verdade, subida na própria máquina a partir de `apps/api/dist`: o `npm test` da raiz constrói a API antes.
- Toda dependência de fora (API de terceiros, modelo de IA) tem tempo máximo e uma resposta reserva.
- Commits pequenos, mensagem em português dizendo o que mudou. O trabalho entra por branch e pull request; ninguém empurra direto na `main`.
- Chaves e senhas nunca no repositório. Variável `VITE_*` vai para o navegador: não colocar segredo nela.
- Python (`apps/ia`): tipado, `ruff` (linha de 100), teste sem rede (embedder e modelos falsos), chave de provedor só no serviço `ia`.
- A linha `Co-Authored-By` em commit feito com agente fica a critério de quem pede: cada um configura no próprio agente, e o agente não põe nem tira a linha por conta própria. Quem pediu a mudança revisa e responde por ela. O uso de IA é declarado no `README.md`, para o projeto inteiro.

## Como o repositório funciona

- `@app/contract` é lido como fonte pelo front (alias no `vite.config.ts`) e como `dist/` pela API. Depois de mexer no contrato, a API só enxerga a mudança após `npm run build -w @app/contract` (os scripts `dev`, `typecheck`, `test` e `build` da raiz fazem isso antes).
- Mudou texto de documento: rode `npm test`; o gabarito diz o que quebrou. `npm run gabarito -w @app/api` mostra o rastro de cada decisão do motor da API e falha com regra inventada em qualquer conjunto.
- A base é o kit do desafio expandido. Os 12 itens do kit (`KIT_ITEMS`, em `documents.ts`, com o título de cada um) ficam sem mudar uma letra: no regulamento, nas taxas e no KYC o título é a primeira palavra-chave; na FAQ, a pergunta abre o texto. `apps/api/src/base.export.test.ts` compara esses itens e os cabeçalhos com a cópia do kit em `packages/contract/src/fixtures/kit/`. Item novo do time entra no capítulo do documento dono (2.x Taxas, 3.x KYC, 4.x FAQ, o resto no regulamento), sem contradizer o kit, e, no regulamento, igual na v1 e na v2.
- O conflito deliberado fica em `DIVERGENCES` (`packages/contract/src/fixtures/documents.ts`): a aplicação mínima, 5.3 contra 10.3 do regulamento, nas duas versões. A API responde "não sei" sem citar nenhum lado sempre que a busca cai num item marcado: `citations` fica vazia e o trecho de cada lado vai em `conflict`. Com a IA ligada, isso é regra fechada só quando a busca casa todos os termos da pergunta com o item divergente; no resto, a pergunta vai à IA, e item divergente que ela escolher vira conflito do mesmo jeito. O motor de exemplo só faz isso quando uma das intenções dele cita um item marcado. Nenhuma pergunta da FAQ e nenhum item da tabela de taxas podem falar de aplicação mínima: o 9.1 passaria a decidir o conflito.
- Assunto que os documentos dizem não cobrir (ou que nenhum item trata) fica em `GAPS`, no mesmo arquivo: liquidação do resgate, imposto de renda e tributos, câmbio e spread, custo do resgate e idade mínima. Os gatilhos são expressões regulares sobre a pergunta normalizada, em `engine/gaps.ts` para os dois motores, e rodam depois de recusa e recomendação e antes da conta de datas e da busca. A resposta é `abstained`, com encaminhamento ("regra ausente na base") e `Answer.basis`: o primeiro item da lista da lacuna que vale na data (nunca versão futura); `citations` fica vazia. Lacuna nova entra em `GAPS`, com casos de gatilho em `apps/api/src/corpus.test.ts` (o que deve e o que não deve disparar) e no gabarito. Gatilho largo demais rouba pergunta de outro assunto: "cai" sozinho, "conta", "menor" e "cotista" ficam de fora de propósito.
- O placar confere o `basis` quando o caso pede (`expect.basis`) e não o conta como citação: abstenção com `basis` não inventa regra, mas `basis` com trecho que não é literal inventa.
- O conjunto do kit (`kitGabarito`, Q01 a Q12, com a data de referência e a rubrica do kit) bloqueia o CI nos dois motores e pela rota. As perguntas do kit são dado de avaliação: não entram nos documentos nem no corpus da IA, e o conjunto `kitGabarito` não entra em `eval-dev.json` (a Q01 repete a pergunta da P01, do conjunto de polaridade). `newBaseHeldOut` (H26 em diante) é fora da amostra: não ajuste o motor a essas perguntas; pergunta nova de desenvolvimento entra em outro conjunto.
- `POST /api/ask` aceita `ASK_RATE_LIMIT` perguntas por minuto de cada IP, nunca menos de 30. São três valores: 30 é o padrão do código, que vale no `docker-compose.dev.yml` (ele não repassa a variável) e no Node direto; 32 vem no `.env.example` e vale no `docker compose up` com o `.env` copiado (o placar tem 32 perguntas); 120 é o da máquina da demo (`docs/DEPLOY.md`, "Valores da demo"). Testando com `curl` na própria máquina, todas as perguntas vêm do mesmo IP: com 30, a 31ª no minuto recebe 429; com 32, a 33ª. Reiniciar a API zera a contagem.
- As outras rotas que gravam ou chamam serviço têm limite por IP e por minuto: `FEEDBACK_RATE_LIMIT` (60), `HANDOFF_RATE_LIMIT` (20), `ITEMS_RATE_LIMIT` (30, POST e PATCH) e `VOICE_RATE_LIMIT` (20). Rota nova que grava ou chama serviço ganha um limite em `RouteLimits` (`apps/api/src/rate-limit.ts`).
- Cada resposta de `/ask` gera uma linha JSON `"type":"answer"` na saída padrão (`apps/api/src/security/answer-log.ts`), sem a pergunta em texto: só o HMAC-SHA256 da forma normalizada (`questionHmac`), com a chave de `LOG_HASH_KEY` ou uma sorteada por processo. A linha leva `origin`, `model`, `referenceDate` e `baseVersion` de `Answer.meta`. Campo novo no registro entra no `answerRecord` e no teste "Registro".
- `POST /api/ask` aceita `referenceDate` (AAAA-MM-DD); data escrita na pergunta vale mais, e "Apliquei em ..." continua sendo data de aplicação. A busca usa os documentos vigentes nessa data: `validFrom` ≤ data ≤ `validUntil`, e no dia em que duas versões cobrem a data vale a que tem `replaces`. Recusa e recomendação citam o que vale hoje. O motor de exemplo do navegador ignora `referenceDate`.
- Com `LLM_ENABLED=1`, só as regras fechadas (recusas, recomendação, lacunas, datas, contas de dias e de cotas, divergência marcada) respondem sem IA; o resto vai ao serviço de IA com os ids vigentes na data e o prazo que sobra de `IA_TIMEOUT_MS`. Regra fechada nova entra em `isClosed` (`packages/contract/src/engine/answer.ts`). Desligada, a API responde como antes, só pelo motor de regras.
- A IA nunca escreve texto da resposta: `finish` (`engine/finish.ts`) confere ids, trechos e números (`engine/operands.ts`) e o veredito contra a conta do código, e monta a resposta com frases fixas, `plain` e conta. Reprovada, uma nova tentativa com o motivo; sem resposta que sirva, motor de regras com `meta.origin = "ai-fallback"`. Campo novo que a IA devolva precisa de conferência em `finish` e de caso em `apps/api/src/ia.test.ts`.
- Os testes da IA usam `FakeIa` (roteiro e modos de falha) e `RuleBackedIa`; com `RuleBackedIa`, o caminho completo tem de dar as mesmas respostas do motor de regras (teste "RuleBackedIa" em `ia.test.ts`). Nenhum teste chama rede. Teste que cria o `AskController` usa `askController()` de `apps/api/src/testing.ts`, que injeta o motor sem IA: nenhum teste herda `LLM_ENABLED` do ambiente.
- Item escolhido pela IA precisa estar entre os vigentes na data e entre os candidatos da busca que o serviço devolveu (`retrieval`). Quando o item principal não está entre os 20 primeiros do BM25 da API, sai um aviso no log, sem a pergunta. O circuit breaker (`ia/breaker.ts`) conta só falha de infraestrutura (rede, HTTP 5xx, prazo da primeira chamada) e, depois de aberto, deixa passar uma pergunta de teste por vez.
- Mudou texto de `documents.ts` ou o gabarito: rode `npm run corpus:export -w @app/api` e versione `apps/ia/data/` e `docs/base/`. O `npm test` falha enquanto `corpus.json`, `eval-dev.json` ou os arquivos de `docs/base/` estiverem diferentes do que o export gera.
- O prazo do resgate e a troca de versão saem dos documentos (`minDays` do 7.2 vigente, `validFrom` e `validUntil`), nunca de data ou número escrito no motor. Não há regra de transição pela data da aplicação: vale o 7.2 da versão vigente na data da pergunta, e data que cairia antes dessa versão valer não aparece na resposta. A taxa fixa da conta de cotas é lida do item da Tabela de Taxas que diz "taxa fixa ... por aquisição"; a conta não arredonda.
- O serviço `ia` sobe por `uvicorn --factory lina_ia.app:create_app`. Provedores em `IA_PROVIDERS` (vazio: Groq e Cloudflare, só com chave; Anthropic só quando nomeada), orçamento por provedor em `IA_BUDGET_<PROVEDOR>` (o compose repassa os três), busca densa desligável com `IA_EMBEDDINGS=off`. Telemetria do LangSmith e do ONNX Runtime desligada (`ORT_DISABLE_TELEMETRY=1`). O comparativo de modelos é `apps/ia/scripts/bakeoff.py` e a medição da busca, `apps/ia/scripts/measure_retrieval.py` (ver `apps/ia/README.md`). O comparativo aceita também `opencode:<modelo>` (OpenCode Go, com `OPENCODE_API_KEY`); esse provedor é recusado em `IA_PROVIDERS`, porque os termos de uso dele não permitem servir uma aplicação pública.
- `baseVersion` é o SHA-256 do JSON canônico dos documentos inteiros (`base-version.ts`): mudou uma letra de um documento, muda a versão. `GAPS` e `KIT_ITEMS` ficam fora do hash: mudar um gatilho de lacuna não muda `baseVersion`. A lista de documentos não deve ser alterada depois de usada (o índice e a versão ficam em cache por lista).
- Eventos de segurança ficam em `apps/api/src/security/`. O middleware (`http.ts`) recusa IP bloqueado, olha a URL e, quando a resposta termina, transforma 400, 404, 429 e 500 em evento, inclusive fora de `/api`. O interceptor olha o corpo. O `SecurityMonitor` (`monitor.ts`) conta por IP numa janela deslizante e solta `security_alert`; só ele vê o IP inteiro, e no log sai a rede truncada (`ip.ts`). `summarizeSecurity` (`summary.ts`) é o resumo da última hora que o alerta de incidente lê.
- `npm run incidente:simular -w @app/api` sobe a API em memória, dispara o incidente simulado e imprime o alerta do modelo fixo; o teste compara a saída com `docs/incidente-exemplo.md`. Com `-- --ia` e o serviço de IA no ar, sai a reescrita do modelo, que vai para `docs/incidente-exemplo-ia.md`; o teste "exemplo da IA publicado" passa esse arquivo por `verifyIncidentRewrite`. Mudou o modelo fixo ou a simulação: gere os dois de novo.
- Alertas: `SECURITY_WINDOW_MS` (60000), `SECURITY_SCAN_THRESHOLD` (20), `SECURITY_BRUTE_FORCE_THRESHOLD` (20) e `SECURITY_INJECTION_THRESHOLD` (5). `SECURITY_BLOCK=1` bloqueia por `SECURITY_BLOCK_MS` (600000) o IP que gerou alerta; vem desligado e só deve ser ligado com `TRUST_PROXY` certo, senão todo pedido parece vir do proxy. Testando com `curl` na própria máquina, os 404 e 400 contam para os alertas do seu IP; reiniciar a API zera tudo.
- `configureApp` (`apps/api/src/app.module.ts`) é o que `main.ts` faz antes de ouvir a porta; `security.http.test.ts` sobe a API do mesmo jeito.
- Em cada resposta a Lina faz uma cena na mesa (`LinaScene.tsx`): linha do dedo ao item citado, moedas no cofrinho, um documento em cada mão quando há `conflict`, papel carimbado na recusa, confete no gabarito sem erro. O roteiro é função pura em `lib/scene.ts` (`sceneOf`, `BEATS`, `sceneLook`); cena nova entra lá, com teste. A camada pergunta à Lina onde estão o dedo e as palmas (`LinaHandle`), e os pontos de cada pose ficam em `marks` (`lib/rig.ts`). Só existe na mesa (900 px ou mais), com a Lina ao lado dela (em janela estreita a coluna da Lina vai para cima da mesa, e a cena não é desenhada), e some com `prefers-reduced-motion`.
- A página da mesa tem a altura da janela e não rola (`.desk-page`). As perguntas anteriores ficam numa barra à direita (`HistoryPanel.tsx`), que o botão de menu no canto da mesa abre e fecha: em janela de 1600 px ou mais ela começa aberta e ocupa a própria coluna, e abaixo disso abre por cima da mesa, e em janela baixa a coluna da Lina encolhe (regras `max-height` em `styles.css` e `deskLinaSize`, em `lib/layout.ts`). A Lina ocupa a altura que sobra na coluna (de 72 a 150 px), medida a cada desenho: coisa nova na coluna tira espaço dela. A resposta também se ajusta à altura da mesa, para não rolar dentro dela: em mesa baixa (`@container desk`, em `styles.css`) a folha fica mais larga e sem os itens vizinhos, e o que ainda não couber encolhe até 72% (`deskFit`, em `lib/layout.ts`, procura a maior escala em que cabe; aplicada como `zoom` em `.desk__fit`, resposta por resposta); só abaixo disso a resposta rola por dentro da mesa. Em janela com menos de 760 px de altura as perguntas de exemplo ficam no cabeçalho, e a linha delas acima do campo some. Acima disso a mesa vai até o topo da página: a marca fica em cima da coluna da Lina e o "Tente me enganar", no pé dela.
- A visita tem conversas (`Turn.thread`, em `useConversation.ts`; `lib/threads.ts` junta as perguntas por conversa). O que se pergunta entra na conversa aberta, inclusive numa antiga reaberta pela barra; "Nova conversa" começa outra. Cada conversa lembra o modo em que foi feita (`Turn.trick`; `modeOf`, em `lib/threads.ts`): "Tente me enganar" e "Voltar às perguntas" começam uma conversa no outro modo e deixam as anteriores na barra, abrir uma conversa antiga volta ao modo dela, e o placar de tentativas conta só as recusas da conversa aberta (`refusedIn`). As conversas ficam guardadas no navegador (`lib/visit.ts`, chave `lina.visit` no `localStorage`): atualizar a página ou abrir o site outro dia traz de volta as perguntas com a resposta inteira, a conversa aberta, a resposta na mesa, o joinha e o protocolo; pergunta que estava em busca volta como erro, com "Tentar de novo". O que está guardado some com "Apagar conversas" (rodapé da mesa e menu dos três pontinhos, só quando há conversa), depois de 7 dias, quando a primeira resposta nova vem de outra `baseVersion` (as respondidas com a base antiga saem) e quando o formato não bate (`VISIT_VERSION`); o placar do gabarito não é guardado, e navegador sem `localStorage` só não guarda. A mesa mostra as respostas da conversa aberta uma embaixo da outra (`.desk__page`, uma por pergunta, com a altura da mesa) e rola de uma para a outra dentro de `.desk__scroll`, parando sempre numa resposta inteira (`scroll-snap`). Um giro da roda, ↑/↓ e PageUp/PageDown passam uma resposta, e os pontos na borda direita (`Rail`, em `DeskView.tsx`) levam a qualquer uma. Está "na mesa" a resposta que cobre o meio dela (`.desk__page--on`): é a ela que a Lina reage, é com ela a cena e é ela que a barra marca. As contas da rolagem são funções puras de `lib/layout.ts` (`pageAt`, `wheelStep`, `wheelRest`, `arrived`). Uma resposta sozinha na mesa fica como sempre ficou: os pontos só aparecem a partir da segunda pergunta da conversa, e a barra sem nenhuma pergunta mostra só o título e o texto de vazia. A conversa do celular (`ChatView.tsx`) segue uma lista só, com todas as perguntas; o "+" do cabeçalho é o "Nova conversa".
- A Lina é a pilha de camadas rígidas do kit. `VITE_LINA_MESH=on` desenha a da mesa em malha (`LinaMesh.tsx`): a arte deforma de leve, sem mudar cor. Vem desligada no `.env.example`, no Dockerfile do front e no `docker-compose.yml`, porque o kit pede para manter as proporções da personagem. As contas do shader e as de `deformPoint` (`lib/rig.ts`) são as mesmas: mudou uma, mude a outra.
- A voz vem desligada (`VITE_VOICE_MODE=off` no `docker-compose.yml`, no Dockerfile do front e no `.env.example`); `browser` liga a do navegador. A máquina da demo roda com `api` (`docs/DEPLOY.md`, "Valores da demo"). Com `api`, as rotas `/api/voice/*` chamam o ElevenLabs (`apps/api/src/voice.ts`), com a chave (`ELEVENLABS_API_KEY`) só no serviço `api`. Sem a chave, respondem 501; sem `ELEVENLABS_VOICE_ID`, só o microfone funciona. O `/voice/speak` só lê o texto de uma resposta dada pelo `/ask`: o `AskController` anota `spokenText(answer)` (função do contrato, a mesma que a tela usa) em `SpokenAnswers`, e texto de fora recebe 400; mudou o que o "Ouvir" lê, mude `spokenText`, nunca só um dos lados. O `/voice/transcribe` só manda ao serviço a gravação da tela: `webmOpusSeconds` (`apps/api/src/webm.ts`) lê a duração no próprio arquivo, e o que não é WebM com uma faixa de Opus de até 35 s recebe 400 (o serviço cobra por segundo, não por byte); mudou o que o microfone grava (`useVoice.ts`), mude a conferência. Falha do serviço, serviço ocupado (`VOICE_MAX_CONCURRENT`) ou teto do dia, de todos e de cada IP (`VOICE_DAILY_CHARS`, `VOICE_DAILY_CHARS_PER_IP`, `VOICE_DAILY_AUDIO_SECONDS`, `VOICE_DAILY_AUDIO_SECONDS_PER_IP`), dá 503, e o "Ouvir" cai para a voz do navegador. O log da voz nunca leva o texto lido nem o transcrito. O áudio já lido e a contagem do teto ficam na memória da API: cada deploy zera os dois. Os testes usam um `fetch` de mentira (`voice.test.ts`), um ElevenLabs de mentira na própria máquina (`voice.http.test.ts`, por `ELEVENLABS_URL`) e o áudio de `voice.fixture.ts` (uma gravação de verdade do Chrome e um montador de WebM).
- Os Dockerfiles do front e da API usam a raiz do repositório como contexto, por causa do pacote de contrato. Pacote novo em `packages/` precisa entrar nos dois.
- Variáveis `VITE_*` entram no JavaScript na hora do build: mudou uma, é preciso `--build`.
- O `widget.js` sai de um build à parte, feito pelo plugin `lina-widget` do `apps/web/vite.config.ts`: o `npm run build` grava `dist/widget.js` depois do resto, e o `npm run dev` o serve em `/widget.js`. O nginx o entrega sem cache longo, então publicação nova chega aos sites que colaram o código.
- O Docker de desenvolvimento guarda `node_modules` num volume. Mudou dependência e algo ficou estranho: `docker compose -f docker-compose.dev.yml down -v` e suba de novo.
- Sem `DATABASE_URL`, os dados ficam em memória e somem quando a API reinicia (em desenvolvimento, a cada arquivo da API salvo).
- A tabela do banco é criada pela própria API ao subir (`items.store.ts`). Mudou uma coluna, a tabela antiga não muda sozinha: em desenvolvimento, `down -v` apaga o banco; na máquina da demo, altere a tabela à mão.
- Na máquina da demo só o front é publicado para fora. A API (`127.0.0.1:3000`) só responde na própria máquina; o banco não publica porta.
- A demo pública só muda por deploy, e merge na `main` não publica (a variável `AUTO_DEPLOY` fica desligada). Para publicar:
  - uma versão: `git tag v1.0 && git push origin v1.0` sobe exatamente aquele commit (a próxima é `v1.1`, `v1.2`...);
  - uma branch ou tag, sem criar tag nova: Actions > Deploy > Run workflow, ou `gh workflow run deploy.yml -f ref=main`.
  Confira o resultado em Actions > Deploy: o passo "Deploy por SSH" termina com "A Lina respondeu à pergunta de teste". Se falhar, o log do passo mostra o motivo; para voltar, rode o deploy com a tag anterior. Detalhes em `docs/DEPLOY.md`, seção 4.
