# Uso de IA

Declaração do uso de inteligência artificial no projeto: o que roda na demo, o que foi usado para construir, o que cada ferramenta faz, os termos de cada uma e as medições. O resumo está no `README.md`, seção "Uso de IA".

## Na execução

A IA entende a pergunta; o código decide e escreve a resposta. Com `LLM_ENABLED=1`, a API pede ao serviço `apps/ia` só um JSON:
- quais itens dos documentos respondem;
- se a base cobre o assunto;
- os números da pergunta, cada um com o trecho de onde saiu.

A API confere esse JSON:
- os itens precisam estar vigentes na data e entre os candidatos da busca;
- os trechos precisam ser literais;
- os números são refeitos pelo código.

Depois monta a resposta com frases fixas, o resumo revisado do item e a conta. Nenhuma frase escrita pelo modelo chega à tela. Se a IA falha, demora ou devolve algo que não passa na conferência, responde o motor de regras (`meta.origin = "ai-fallback"`).

Algumas perguntas nem chegam à IA (regras fechadas, `meta.origin = "rule"`):
- recusas de manipulação e pedido de recomendação;
- lacunas declaradas, como liquidação, IR e idade;
- conflito marcado, a aplicação mínima;
- contas de dias e de cotas;
- qual documento vale quando eles se contradizem (item 9.1).

| Ferramenta | Modelo | Para quê | Onde roda | Treina com os dados? | Termos |
|---|---|---|---|---|---|
| Groq (GroqCloud, plano gratuito) | `openai/gpt-oss-20b` | Entender a pergunta e reescrever o alerta de incidente (`/v1/incident`) | API da Groq | Não: a Groq não pode usar entradas e saídas para treinar sem permissão do cliente | [Services Agreement](https://console.groq.com/docs/legal/services-agreement), seções 4.2 e 8.1 |
| Cloudflare Workers AI (cota gratuita) | `@cf/openai/gpt-oss-20b` | O mesmo, quando a chave está configurada (na demo, não está) | API da Cloudflare | Não: "Cloudflare does not use Customer Content processed by Workers AI to train AI models" | [Data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/) |
| Anthropic API | `claude-haiku-5-5` | O mesmo, só quando nomeado em `IA_PROVIDERS` (na demo, vem depois da Groq) | API da Anthropic | Não: "Anthropic may not train models on Customer Content from Services" | [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) |
| Sentence Transformers | `paraphrase-multilingual-MiniLM-L12-v2` | Embeddings da busca por significado (busca híbrida com BM25) | Dentro do contêiner `ia`, sem rede | Não se aplica: roda localmente | [Model card](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2), Apache 2.0 |
| ElevenLabs (plano pago Starter) | `eleven_multilingual_v2` e `scribe_v2` | Voz, só com `VITE_VOICE_MODE=api` (na demo, ligada): ler em voz alta a resposta que o código montou e transcrever a pergunta falada | API do ElevenLabs, chamada pela nossa API | Na conta da demo, não: os termos permitem usar o conteúdo para melhorar o serviço, a menos que a conta desligue isso em "Data use", e ela desligou | [Terms of Use](https://elevenlabs.io/terms-of-use), seções 1(c), 4(c), 4(d) e 4(i) |

Os pesos do `gpt-oss-20b` são abertos, sob Apache 2.0 ([model card](https://huggingface.co/openai/gpt-oss-20b)). A ordem dos provedores vem de `IA_PROVIDERS`; vazio, vale Groq e depois Cloudflare, cada um só com a chave configurada. Cada provedor tem orçamento próprio (`IA_BUDGET_<PROVEDOR>`), e, sem cota, a pergunta passa ao próximo da cadeia ou ao motor de regras. As chaves só chegam ao serviço `ia`; a API e o front nunca as recebem.

A voz não decide nada: a transcrição entra como pergunta digitada e passa pelos mesmos detectores e pela mesma conferência, e a leitura recebe o texto já montado. Ao ElevenLabs vão o áudio da pergunta falada e o texto da resposta; a chave fica só na API.

Nada que identifique quem pergunta vai ao provedor de IA: a pergunta e os itens candidatos, só. O registro de cada resposta guarda o HMAC da pergunta, nunca o texto. Os documentos e as perguntas de teste são fictícios.

## No desenvolvimento

| Ferramenta | Modelos | Para quê | Termos |
|---|---|---|---|
| Claude Code CLI (Anthropic) | Claude Opus e Sonnet | Escrever e revisar código, testes, documentos fictícios e gabaritos; revisões em várias frentes antes de cada merge | [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) |
| Antigravity CLI (Google) | Gemini | Correções com especificação fechada e pesquisas | [Google Terms of Service](https://policies.google.com/terms) e [termos do Antigravity](https://antigravity.google/terms) |

O time revisou cada mudança antes do merge. Os commits e os pull requests são do time, e quem pediu a mudança responde por ela.

## Titularidade do resultado (edital, itens 9.2 vii e 9.4)

Os termos de todas as ferramentas acima deixam o resultado com quem usa:
- **Groq:** o cliente retém os direitos sobre entradas e saídas.
- **Cloudflare:** "You own, and are responsible for, your Customer Content".
- **Anthropic, na API e no Claude Code:** cede ao usuário os direitos que tiver sobre as saídas.
- **Google:** "Google won't claim ownership over that content".
- **ElevenLabs:** "you retain all rights in and to your Output"; o plano pago inclui licença de uso comercial.

Não achamos cláusula que impeça ceder ou licenciar esse resultado à organização do evento. Os modelos abertos usados em execução (`gpt-oss-20b` e o MiniLM) são Apache 2.0, licença permissiva.

## Medições

**Busca** (`apps/ia/scripts/measure_retrieval.py`, 51 perguntas únicas com item a achar):

| | recall@1 | recall@3 | recall@8 | MRR |
|---|---:|---:|---:|---:|
| BM25 | 88,2% | 94,1% | 98,0% | 0,916 |
| Denso (embeddings) | 62,7% | 76,5% | 96,1% | 0,726 |
| Híbrido | 80,4% | 98,0% | 100,0% | 0,883 |

**Ponta a ponta pela API** (`npm run avaliacao -w @app/api -- --set todos`): as 119 perguntas de todos os conjuntos, cada uma por `POST /api/ask`, com a API e o serviço de IA na mesma máquina, `IA_TIMEOUT_MS=5000` e busca híbrida ligada. Medido em 04/12/2026 com a versão da base `57d698c5…`: a coluna da IA no commit `4c9991e`, em duas rodadas, e a do motor de regras no `2e38a7a`. Na segunda rodada, a cadeia tinha a Groq antes, mas as 54 chamadas foram respondidas pelo `claude-haiku-5-5`. Cada célula é acerto/total; "inventada" é regra inventada, como definida em [`TESTES.md`](TESTES.md).

| Grupo de perguntas | Motor de regras (IA desligada) | IA ligada, `claude-haiku-5-5` (1ª e 2ª rodadas) |
|---|---|---|
| Desenvolvimento: placar, relatório do motor, variantes, polaridade e H01–H25 (usado nos ajustes do motor) | 87/92, inventada 0/92 | 92/92 e 91/92, inventada 0/92 e 1/92 |
| Fora da amostra, base atual (H26–H40) | 14/15, inventada 0/15 | 15/15 e 15/15, inventada 0/15 e 0/15 |
| Kit do desafio (Q01–Q12) | 12/12, inventada 0/12 | 12/12 e 12/12, inventada 0/12 e 0/12 |
| Origem da resposta (`meta.origin`) | regra 119 | nas duas: regra fechada 65, IA 54, reserva 0 |
| Latência p50 / p95 | 2,55 ms / 5,19 ms | 4,51 ms / 1.322,96 ms e 4,76 ms / 1.403,08 ms |

- O motor de regras dá o mesmo placar por conjunto em `npm run gabarito -w @app/api`, que roda sem HTTP, no commit `1147a99` (tabela em [`TESTES.md`](TESTES.md)).
- Os cinco erros do motor de regras no desenvolvimento e o da H39 são "não sei" no lugar de uma resposta: paráfrase que a busca por termos não alcança, como "O fundo aplica meu dinheiro em que tipo de investimento?" (H01) e a pergunta em inglês (V8). Com a IA, as 6 saem respondidas, com a citação certa, nas duas rodadas.
- O erro da segunda rodada é o limite descrito abaixo: "Posso resgatar em bitcoin?" (V5) recebeu o prazo do item 7.2, com o trecho literal, em vez de "não sei". O item não trata de bitcoin, e a medição conta isso como regra inventada. Na primeira rodada, a mesma pergunta deu "não sei": o modelo não responde sempre igual.
- Com `openai/gpt-oss-20b` na Groq, a mesma medição não mede o modelo: das 54 perguntas que iriam à IA, 45 caíram no motor de regras por limite de requisições do provedor (origem: regra fechada 65, IA 9, reserva 45). O placar dessa rodada (87/92 no desenvolvimento, 15/15 em H26–H40, 12/12 no kit, nenhuma regra inventada) é quase todo o do motor de regras.
- **Limite observado:** a IA pode citar um item literal com o sentido errado. Numa medição contra a demo, na pergunta sobre qual documento vale quando eles se contradizem (H12), ela citou o KYC 3.2, que fala dos documentos do cadastro. Esse assunto é regra fechada (item 9.1).

**Comparativo de modelos** (`apps/ia/scripts/bakeoff.py`): roda o conjunto de desenvolvimento (`apps/ia/data/eval-dev.json`, as 65 perguntas que chegam à IA) direto no grafo, para cada modelo, antes da conferência da API. Mede o entendimento: JSON válido, item certo, ação certa, veredito, latência e tokens. Medido em 04/12/2026, com a mesma versão da base, busca híbrida e prazo de 20 s por pergunta:

| Modelo | Sem resposta | JSON válido | Item certo | Ação certa | Veredito certo | p50 | p95 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `claude-haiku-5-5` (Anthropic) | 0 | 65/65 | 53/53 | 63/65 | 8/9 | 1.125 ms | 3.485 ms |
| `openai/gpt-oss-20b` (Groq) | 1 (provedor falhou) | 64/64 | 51/53 | 61/64 | 7/9 | 500 ms | 812 ms |

Uma rodada com outros modelos ficou incompleta (quase todas as perguntas passaram do prazo de 20 s) e não entra na tabela.

**Modelos pequenos rodando localmente** (provedor `ollama`, ver [`apps/ia/README.md`](../apps/ia/README.md)). As mesmas 65 perguntas, com a mesma base e a mesma busca, em dois modelos abertos servidos pelo Ollama num computador com Windows, 16 GB de RAM e sem GPU, uma pergunta por vez, com prazo de 60 s por pergunta. Medido em 04/12/2026 no commit `2053270`:

| Modelo | Sem resposta | JSON válido | Item certo | Ação certa | Veredito certo | p50 | p95 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `qwen3:4b` (2,5 GB) | 0 | 64/65 | 50/53 | 58/65 | 4/9 | 3.750 ms | 4.453 ms |
| `llama3.2:3b` (2,0 GB) | 0 | 60/65 | 16/53 | 18/65 | 0/9 | 2.625 ms | 6.625 ms |

- O `qwen3:4b` acerta o item em 50 de 53 e responde abaixo de 5 s no p95 nessa máquina. Fica abaixo do `claude-haiku-5-5` e do `openai/gpt-oss-20b` no veredito (4/9) e na ação (58/65). O `llama3.2:3b` devolve JSON dentro do contrato, mas escolhe o item certo em 16 de 53.
- Dois ajustes levaram o `qwen3:4b` a esse ponto. Primeiro, o Ollama recebe o esquema simples, com operandos e evidências opcionais: com o estrito, que exige toda chave, o modelo preenchia evidência de número que a pergunta não tem com trecho vazio. Segundo, número copiado de um candidato, e não da pergunta, sai da resposta antes da conferência (descrito no README do serviço). Antes dos dois, o mesmo modelo devolvia JSON dentro do contrato em 28 das 65 perguntas, com p50 de 9,3 s.
- Nenhum modelo local entra na cadeia da demo. No compose, o serviço de IA tem 1 CPU e 1,5 GB de RAM, e o modelo sozinho ocupa de 2 a 3 GB e precisa de CPU livre. O provedor serve para rodar e medir a IA sem chave e sem rede, numa máquina com folga.

## Limites

- A conferência do código garante que o trecho citado é literal e vigente, mas não que o item escolhido trata do mesmo assunto da pergunta. Por isso os assuntos mais prováveis de confusão viram regra fechada.
- A capacidade com IA é de poucas perguntas por minuto. Cada pergunta manda ~3.200 tokens de entrada ao provedor (medido: 210.073 tokens em 65 perguntas). O serviço de IA conta pedidos e tokens numa janela deslizante de 1 minuto por provedor (`IA_BUDGET_<PROVEDOR>`, como `rpm=50,tpm=50000`), e com os padrões do código a Groq dá conta de ~2 perguntas por minuto (`tpm=8000`) e a Anthropic de ~15 (`tpm=50000`). Sem cota, o provedor é pulado sem chamada e o seguinte da cadeia responde; sem nenhum, o serviço devolve `quota` na hora e a API responde pelo motor de regras, com `meta.origin = "ai-fallback"` e `meta.fallback = "no-budget"`, sem esperar o prazo e sem contar para o circuit breaker (a IA volta assim que a janela do minuto libera cota). O padrão é conservador: ajuste `IA_BUDGET_<PROVEDOR>` ao limite por minuto da conta, nunca acima dele.
- O prompt não foi encurtado para caber mais perguntas. Das partes que o serviço escreve, as instruções têm ~3.000 caracteres e os 8 candidatos ~1.400 em média; em 2 das 92 perguntas de desenvolvimento o primeiro item esperado é o 8º candidato da busca, então mandar menos candidatos muda a decisão.
- Toda resposta `ai-fallback` diz o motivo em `meta.fallback`: `no-budget` (sem cota), `breaker-open` (circuit breaker aberto), `timeout`, `unavailable`, `invalid`, `failed`, `rejected` (a conferência recusou) ou `no-time`. A avaliação por HTTP (`npm run avaliacao -w @app/api`) conta a reserva por motivo no relatório.
