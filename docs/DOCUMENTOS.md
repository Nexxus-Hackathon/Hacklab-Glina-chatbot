# Documentos fictícios

A base que a Lina consulta: os documentos, o conflito deliberado e as lacunas declaradas. O resumo está no [README](../README.md#documentos-fictícios).

Os documentos são **fictícios**: a base é o kit do desafio 7 do Hacklab Glina 2026, expandido pelo time. Não descrevem a Glina nem um produto real e não têm valor jurídico nem regulatório. O texto integral está em [`packages/contract/src/fixtures/documents.ts`](../packages/contract/src/fixtures/documents.ts) e publicado no formato do kit, um arquivo por documento (título, versão, vigência, itens numerados e a marca FICTÍCIO), em [`docs/base/`](base/).

| Documento | Versão | Vigência | Situação |
|---|---|---|---|
| Regulamento da Estrutura Horizonte | v2 | desde 01/10/2026 | vigente, substitui integralmente a v1 |
| Regulamento da Estrutura Horizonte | v1 | 01/01/2026 a 30/09/2026 | arquivada: só responde pergunta com data de referência na vigência dela |
| Perguntas frequentes (FAQ) | v1 | desde 01/10/2026 | vigente; as perguntas acrescentadas pelo time apontam para o item oficial |
| Tabela de taxas | v1 | desde 01/01/2026 | vigente |
| Política de documentos de teste (KYC) | v1 | desde 01/01/2026 | vigente |

Os 12 itens do kit (regulamento 1.1, 7.2 e 9.1; taxas 2.1 e 2.2; KYC 3.1 e 3.2; FAQ 4.1, 4.2 e 4.3) estão sem mudar uma letra, e um teste compara cada um com o arquivo do kit. Os outros itens foram acrescentados pelo time onde o kit é silencioso (como a aplicação vira cotas, garantia, atendimento, conta, outras taxas e cadastro), sem contradizer o kit. Cada capítulo tem um dono: 2.x é a Tabela de Taxas, 3.x a Política KYC, 4.x a FAQ, e o regulamento usa 1 e 5 a 10. Da v1 para a v2 do regulamento mudam só os itens do kit: o prazo do 7.2 (de 60 para 30 dias corridos da aquisição), a frase de encaminhamento do 1.1 e o 9.1 (prioridade documental), que só existe na v2.

**Conflito deliberado.** O regulamento diz duas coisas sobre a aplicação mínima: o item 5.3 diz US$ 100 e o 10.3, US$ 50, nas duas versões. O 9.1 não decide, porque só põe o regulamento acima da FAQ e os dois lados estão no mesmo regulamento, e nenhum documento diz qual item vale. Como manda o 1.1 da v2 ("documentos conflitantes sem prioridade definida"), a Lina não escolhe lado: responde que os documentos oficiais dizem coisas diferentes, não cita nenhum dos trechos (eles vêm em `conflict`) e encaminha a pergunta com a anotação "documentos divergentes". O assunto fica em `DIVERGENCES`, no mesmo arquivo dos documentos.

**Lacunas declaradas.** Os documentos dizem o que não cobrem, e a Lina responde "não sei", encaminha com a anotação "regra ausente na base" e traz em `basis` o item que declara a falta, de um documento vigente na data:

| Assunto | `basis` a partir de 01/10/2026 | `basis` até 30/09/2026 |
|---|---|---|
| Prazo e forma de pagamento do resgate (liquidação) | Regulamento v2, 7.2 | Regulamento v1, 7.2 |
| Imposto de renda e tributos | FAQ, 4.3 | Tabela de taxas, 2.1 |
| Câmbio e spread | Tabela de taxas, 2.1 | Tabela de taxas, 2.1 |
| Custo do resgate | Regulamento v2, 1.1 (encaminhamento) | Regulamento v1, 8.2 (encaminhamento) |
| Idade mínima e quem pode participar | Regulamento v2, 1.1 (encaminhamento) | Regulamento v1, 8.2 (encaminhamento) |

Custo do resgate e idade mínima não estão em nenhum item: a taxa fixa da tabela é por aquisição, e o KYC só define os documentos de teste. Nesses dois, o `basis` é a regra que manda encaminhar a uma pessoa.
