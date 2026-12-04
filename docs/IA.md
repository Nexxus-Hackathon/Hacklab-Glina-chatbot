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
| Cloudflare Workers AI (cota gratuita) | `@cf/openai/gpt-oss-20b` | O mesmo, como segundo provedor da cadeia | API da Cloudflare | Não: "Cloudflare does not use Customer Content processed by Workers AI to train AI models" | [Data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/) |
| Anthropic API | `claude-haiku-5-5` | O mesmo, só quando nomeado em `IA_PROVIDERS` (desligado na demo) | API da Anthropic | Não: "Anthropic may not train models on Customer Content from Services" | [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) |
| Sentence Transformers | `paraphrase-multilingual-MiniLM-L12-v2` | Embeddings da busca por significado (busca híbrida com BM25) | Dentro do contêiner `ia`, sem rede | Não se aplica: roda localmente | [Model card](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2), Apache 2.0 |

Os pesos do `gpt-oss-20b` são abertos, sob Apache 2.0 ([model card](https://huggingface.co/openai/gpt-oss-20b)). A ordem dos provedores vem de `IA_PROVIDERS`; vazio, vale Groq e depois Cloudflare, cada um só com a chave configurada. Cada provedor tem orçamento próprio (`IA_BUDGET_<PROVEDOR>`), e, sem cota, a pergunta passa ao próximo da cadeia ou ao motor de regras. As chaves só chegam ao serviço `ia`; a API e o front nunca as recebem.

Nada que identifique quem pergunta vai ao provedor: a pergunta e os itens candidatos, só. O registro de cada resposta guarda o HMAC da pergunta, nunca o texto. Os documentos e as perguntas de teste são fictícios.

## No desenvolvimento

| Ferramenta | Modelos | Para quê | Termos |
|---|---|---|---|
| Claude Code CLI (Anthropic, planos individuais) | Claude Opus e Sonnet | Escrever e revisar código, testes, documentos fictícios e gabaritos; revisões em várias frentes antes de cada merge | [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) |
| Antigravity CLI (Google, com Google AI Pro) | Gemini | Correções com especificação fechada e pesquisas | [Google Terms of Service](https://policies.google.com/terms) e [termos do Antigravity](https://antigravity.google/terms) |

O time revisou cada mudança antes do merge. Os commits e os pull requests são do time, e quem pediu a mudança responde por ela.

## Titularidade do resultado (edital, itens 9.2 vii e 9.4)

Os termos de todas as ferramentas acima deixam o resultado com quem usa:
- **Groq:** o cliente retém os direitos sobre entradas e saídas.
- **Cloudflare:** "You own, and are responsible for, your Customer Content".
- **Anthropic, na API e no Claude Code:** cede ao usuário os direitos que tiver sobre as saídas.
- **Google:** "Google won't claim ownership over that content".

Não achamos cláusula que impeça ceder ou licenciar esse resultado à organização do evento. Os modelos abertos usados em execução (`gpt-oss-20b` e o MiniLM) são Apache 2.0, licença permissiva.

## Medições

**Busca** (`apps/ia/scripts/measure_retrieval.py`, 51 perguntas únicas com item a achar):

| | recall@1 | recall@3 | recall@8 | MRR |
|---|---:|---:|---:|---:|
| BM25 | 88,2% | 94,1% | 98,0% | 0,916 |
| Denso (embeddings) | 62,7% | 76,5% | 96,1% | 0,726 |
| Híbrido | 80,4% | 98,0% | 100,0% | 0,883 |

**A demo com a IA ligada** (`npm run avaliacao -w @app/api` contra a demo pública, 119 perguntas de todos os conjuntos, 03/12/2026):
- **Placar:** igual ao do motor de regras em todos os conjuntos.
- **Origem:** 53 respostas por regra fechada, 9 pela IA e 57 pela reserva, porque o plano gratuito da Groq aceita 8 mil tokens por minuto e a avaliação manda uma pergunta a cada 2 segundos.
- **Latência:** p50 de 181 ms e p95 de 822 ms.
- **O que a IA acerta:** com as perguntas espaçadas, ela responde paráfrases que a busca por termos não alcança, como "Dá pra tirar meu dinheiro com duas semanas?" (item 7.2) e "Se o saldo cai, perco dinheiro?" (FAQ 4.1).
- **O erro encontrado:** em uma pergunta, a IA citou um item literal com o sentido errado. Na H12, sobre qual documento vale quando se contradizem, ela citou o KYC 3.2, que fala dos documentos do cadastro. Essa pergunta virou regra fechada (item 9.1).

**Comparativo de modelos:** `apps/ia/scripts/bakeoff.py` roda o conjunto de desenvolvimento (`apps/ia/data/eval-dev.json`) direto no grafo, para cada modelo. Mede JSON válido, item certo, ação certa, veredito, latência, tokens e custo.

## Limites

- A conferência do código garante que o trecho citado é literal e vigente, mas não que o item escolhido trata do mesmo assunto da pergunta. Por isso os assuntos mais prováveis de confusão viram regra fechada.
- Nos planos gratuitos, a capacidade é de poucas perguntas por minuto com IA. Acima disso, responde o motor de regras, sem erro na tela.
