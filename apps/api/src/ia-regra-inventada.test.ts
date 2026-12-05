import assert from "node:assert/strict";
import { test } from "node:test";
import { ABSTAIN_TEXT, answerQuestion, explainQuestion, prepare } from "@app/contract";
import type { Answer } from "@app/contract";
import { CircuitBreaker } from "./ia/breaker";
import { AskEngine } from "./ia/engine";
import { FakeIa } from "./ia/fake";
import type { FakeBody, FakeScript } from "./ia/fake";

/**
 * COBRANÇA QUE OS DOCUMENTOS NÃO TÊM. A IA de mentira devolve o que um modelo de verdade devolveu: para "taxa de
 * corretagem" e "transferir para conta fora do Brasil", a taxa fixa por aquisição (Tabela de Taxas 2.1), que não fala
 * de nenhum dos dois. A resposta tem de ser "não sei". As perguntas vizinhas, em que o item escolhido nomeia o que se
 * cobra, continuam respondidas.
 */

/** "Hoje" fixo: 03/12/2026, meio-dia em Brasília. */
const NOW = new Date("2026-12-03T15:00:00.000Z");
const refs = (answer: Answer): string[] => answer.citations.map((c) => `${c.documentId}#${c.section}`);
const rule = (question: string): Answer => answerQuestion(question, { id: "t", now: NOW });

function engineWith(script: FakeScript) {
  const fake = new FakeIa(script);
  const engine = new AskEngine({ client: fake, breaker: new CircuitBreaker(undefined, () => 0), clock: () => 0 });
  const ask = (question: string) => engine.answer(question, { id: "t", now: NOW, startedAt: 0 });
  return { fake, ask };
}

const answer = (items: string[]): FakeBody => ({ action: "answer", items, verdict: "info" });

function assertAbstained(result: Answer, label: string): void {
  assert.equal(result.kind, "abstained", label);
  assert.equal(result.text, ABSTAIN_TEXT, label);
  assert.deepEqual(result.citations, [], label);
}

/** Cada pergunta, com a IA apontando os itens dados em todas as tentativas, termina em "não sei". */
async function assertAllAbstain(cases: [string, string[]][]): Promise<void> {
  for (const [question, items] of cases) {
    const { answer: result } = await engineWith({ mode: "ok", body: answer(items) }).ask(question);
    assertAbstained(result, question);
  }
}

/** Cada pergunta, com a IA apontando os itens dados, é respondida pela IA com o primeiro deles. */
async function assertAllAnsweredByAi(cases: [string, string[]][]): Promise<void> {
  for (const [question, items] of cases) {
    const { answer: result } = await engineWith({ mode: "ok", body: answer(items) }).ask(question);
    assert.equal(result.kind, "answered", question);
    assert.equal(result.meta?.origin, "ai", question);
    assert.equal(refs(result)[0], items[0], question);
  }
}

test("Cobrança fora dos documentos: \"taxa de corretagem\" apontando a taxa fixa por aquisição vira \"não sei\", sem chamar a IA", async () => {
  const { fake, ask } = engineWith({ mode: "ok", body: answer(["taxas-v1#2.1", "taxas-v1#2.2"]) });
  const { answer: result } = await ask("Qual a taxa de corretagem?");
  assertAbstained(result, "corretagem");
  assert.equal(result.meta?.origin, "rule");
  assert.equal(fake.calls.length, 0);
});

test("Cobrança fora dos documentos: transferir para conta fora do Brasil, com a taxa fixa, a conversão e a conta de cotas, vira \"não sei\"", async () => {
  await assertAllAbstain([
    ["Quanto custa transferir meu dinheiro para uma conta fora do Brasil?", ["taxas-v1#2.1", "taxas-v1#2.2", "regulamento-v2#1.2", "regulamento-v2#5.1"]],
    ["Quanto custa transferir meu dinheiro para uma conta fora do Brasil?", ["taxas-v1#2.7"]],
  ]);
});

test("Cobrança fora dos documentos: flexões de pagar, cobrar e custo também disparam a conferência", async () => {
  await assertAllAbstain([
    ["Quanto pago de corretagem?", ["taxas-v1#2.1"]],
    ["Quais os custos de corretagem?", ["taxas-v1#2.1"]],
    ["Quanto vocês cobram de corretagem?", ["taxas-v1#2.1"]],
    ["Quanto pago para transferir meu dinheiro para uma conta fora do Brasil?", ["taxas-v1#2.1"]],
  ]);
});

test("Cobrança fora dos documentos: o termo de cobrança não conta como assunto, e o assunto que a base não usa derruba a resposta", async () => {
  const cases: [string, string[]][] = [
    ["Qual a taxa de corretagem na aplicação?", ["taxas-v1#2.1"]],
    ["Tem taxa de corretagem ao comprar cotas?", ["taxas-v1#2.1"]],
    ["Quanto custa transferir para um banco no exterior?", ["taxas-v1#2.7"]],
    ["Qual a taxa da B3?", ["taxas-v1#2.1"]],
  ];
  await assertAllAbstain(cases);
  // A reserva é o motor de regras: ele também não pode responder com a taxa vizinha.
  for (const [question] of cases) assertAbstained(rule(question), `motor de regras: ${question}`);
});

test("Cobrança fora dos documentos: citação extra não escapa da conferência", async () => {
  await assertAllAbstain([["Qual o prazo para solicitar o resgate e qual a taxa de corretagem?", ["regulamento-v2#7.2", "taxas-v1#2.1"]]]);
  // Em pergunta de cobrança, citação extra que não nomeia nada do que se pergunta sai da resposta.
  const { answer: result } = await engineWith({ mode: "ok", body: answer(["taxas-v1#2.3", "taxas-v1#2.4", "taxas-v1#2.1"]) }).ask(
    "Abrir a conta custa alguma coisa?",
  );
  assert.deepEqual(refs(result), ["taxas-v1#2.3", "taxas-v1#2.4"]);
});

test("Cobrança nos documentos: o item escolhido nomeia o que se cobra e a IA continua respondendo", async () => {
  await assertAllAnsweredByAi([
    ["Quanto custa cada operação?", ["taxas-v1#2.1", "taxas-v1#2.2"]],
    ["Quanto pago por operação?", ["taxas-v1#2.1"]],
    ["Transferir para outro banco tem custo?", ["taxas-v1#2.7"]],
    ["Quero uma segunda via do extrato em papel, tem tarifa?", ["taxas-v1#2.8"]],
    ["Qual a taxa de administração do fundo?", ["taxas-v1#2.5"]],
    ["Abrir a conta custa alguma coisa?", ["taxas-v1#2.3", "taxas-v1#2.4", "taxas-v1#2.1"]],
    ["Qual a tarifa cobrada por aplicação?", ["taxas-v1#2.1", "taxas-v1#2.2"]],
    ["A taxa é em reais ou dólares?", ["taxas-v1#2.1", "taxas-v1#2.2"]],
    ["Tem taxa?", ["taxas-v1#2.1"]],
  ]);
});

test("Cobrança nos documentos: o item da segunda via do extrato não diz \"taxa\", e mesmo assim responde", async () => {
  await assertAllAnsweredByAi([
    ["Quanto custa o extrato?", ["taxas-v1#2.8"]],
    ["Pedir extrato impresso tem taxa?", ["taxas-v1#2.8"]],
    ["Quanto custa retirar o extrato impresso?", ["taxas-v1#2.8"]],
  ]);
});

test("Cobrança nos documentos: paráfrase com parte das palavras do item continua respondida pela IA", async () => {
  await assertAllAnsweredByAi([
    ["Tem taxa para mandar dinheiro por Pix?", ["taxas-v1#2.7"]],
    ["Qual a tarifa cobrada em cada aporte?", ["taxas-v1#2.1"]],
    ["Quando é feita a cobrança da taxa de administração?", ["taxas-v1#2.5"]],
  ]);
});

test("Cobrança nos documentos: a IA erra o item e a pergunta termina respondida, pela IA na nova tentativa ou pelo motor de regras", async () => {
  const question = "Qual a taxa de administração?";
  const retried = engineWith([{ mode: "ok", body: answer(["taxas-v1#2.1"]) }, { mode: "ok", body: answer(["taxas-v1#2.5"]) }]);
  const second = await retried.ask(question);
  assert.equal(second.answer.meta?.origin, "ai");
  assert.deepEqual(refs(second.answer), ["taxas-v1#2.5"]);
  // O motivo da recusa não sugere "não coberto" e não mostra radicais da busca.
  const feedback = retried.fake.calls[1]?.feedback ?? "";
  assert.match(feedback, /does not name/);
  assert.doesNotMatch(feedback, /not_covered|admini|taxa/);

  const stubborn = await engineWith({ mode: "ok", body: answer(["taxas-v1#2.1"]) }).ask(question);
  assert.equal(stubborn.answer.meta?.origin, "ai-fallback");
  assert.equal(stubborn.answer.kind, "answered");
  assert.deepEqual(refs(stubborn.answer), ["taxas-v1#2.5"]);
});

test("Paráfrase sem cobrança: o item da IA não precisa repetir as palavras da pergunta", async () => {
  const cases: [string, string[]][] = [
    ["Meu assessor consegue aplicar no meu nome sem eu mexer no app?", ["regulamento-v2#5.6"]],
    ["O cadastro é revisto de quanto em quanto tempo depois de aprovado?", ["kyc-v1#3.9"]],
    ["O que define a data da minha aplicação: o envio do dinheiro ou a confirmação de vocês?", ["regulamento-v2#5.2", "regulamento-v2#7.2"]],
  ];
  for (const [question, items] of cases) {
    const { answer: result } = await engineWith({ mode: "ok", body: answer(items) }).ask(question);
    assert.equal(result.kind, "answered", question);
    assert.equal(result.meta?.origin, "ai", question);
    assert.deepEqual(refs(result).slice(0, items.length), items, question);
  }
});

test("Existência de coisa que nenhum item nomeia: \"aplicativo de celular\" com o item do extrato vira \"não sei\", sem chamar a IA", async () => {
  for (const question of ["Vocês têm aplicativo de celular para acompanhar o fundo?", "Vocês têm cartão de crédito?", "Existe atendimento por WhatsApp?"]) {
    const { fake, ask } = engineWith({ mode: "ok", body: answer(["regulamento-v2#10.4"]) });
    const { answer: result } = await ask(question);
    assertAbstained(result, question);
    assert.equal(fake.calls.length, 0, question);
  }
  // Existência de coisa que a base nomeia segue para a IA.
  await assertAllAnsweredByAi([["O fundo tem garantia do FGC?", ["regulamento-v2#6.1"]]]);
});

test("Palavra de apoio não é assunto: lugar, tempo, pedido e advérbio não derrubam a cobrança que a base nomeia", async () => {
  await assertAllAnsweredByAi([
    ["Quanto custa abrir uma conta aqui?", ["taxas-v1#2.3"]],
    ["Quanto vou pagar por mês de manutenção?", ["taxas-v1#2.4"]],
    ["Qual o valor da taxa de administração cobrada anualmente?", ["taxas-v1#2.5"]],
    ["Aumentei para US$ 1.000 minha aplicação, pago a taxa fixa?", ["taxas-v1#2.1"]],
  ]);
  // Cobrança com nome que a base não usa, no mesmo trecho, continua "não sei".
  await assertAllAbstain([
    ["Quanto custa o TED?", ["taxas-v1#2.7"]],
    ["Vocês cobram taxa de custódia?", ["taxas-v1#2.1"]],
  ]);
});

test("Palavra de apoio não é assunto: escrita de chat, demonstrativo, verbo auxiliar, cumprimento e substantivo de apoio não fecham a pergunta que a base responde", async () => {
  const cases: [string, string[]][] = [
    // escrita de chat e demonstrativo
    ["qto custa pra abrir conta nessa plataforma?", ["taxas-v1#2.3"]],
    ["vcs cobram taxa pra abrir conta?", ["taxas-v1#2.3"]],
    ["então tb pago taxa de manutenção nesse fundo?", ["taxas-v1#2.4"]],
    // "de graça" diz o preço; "mesmo" e "será" são conversa e verbo auxiliar
    ["Será que tem algum custo pra abrir conta ou é de graça mesmo?", ["taxas-v1#2.3"]],
    // a conta de quem já é cliente
    ["Vocês cobram alguma coisa todo mês pra manter a conta ativa?", ["taxas-v1#2.4"]],
    ["Tem que pagar alguma coisa só pra ficar com a conta aberta?", ["taxas-v1#2.4"]],
    // cumprimento sem vírgula e pedido antes da pergunta
    ["Boa tarde vocês cobram alguma taxa para abrir a conta", ["taxas-v1#2.3"]],
    ["Sou cliente há pouco tempo e gostaria de saber se a plataforma cobra alguma taxa para abrir a conta.", ["taxas-v1#2.3"]],
    // substantivo de apoio: o que se pergunta vem depois dele
    ["Existe a possibilidade de eu encerrar minha conta?", ["regulamento-v2#10.1"]],
    ["Existe um lugar na plataforma onde eu possa consultar a versão atual do regulamento?", ["regulamento-v2#6.3"]],
    ["Existe algum canal de atendimento para dúvidas?", ["regulamento-v2#8.1"]],
    ["Vocês oferecem cotas em formato de token digital?", ["regulamento-v2#5.5"]],
    // tempo e frequência
    ["Vocês têm atendimento por chat no sábado?", ["regulamento-v2#8.5"]],
    ["Existe revisão periódica do meu cadastro?", ["kyc-v1#3.9"]],
    ["Existe atendimento pra tirar dúvida?", ["regulamento-v2#8.1"]],
  ];
  for (const [question] of cases) {
    assert.notEqual(explainQuestion(question, NOW).reason, "unknown-subject", question);
    assert.equal(prepare(question, { id: "t", now: NOW }).closed, false, question);
  }
  await assertAllAnsweredByAi(cases);
});

test("Palavra de apoio não é assunto: coisa de fora ao lado dela continua \"não sei\", sem chamar a IA", async () => {
  const cases: [string, string[]][] = [
    ["qto custa a anuidade nessa plataforma?", ["taxas-v1#2.4"]],
    ["então vcs cobram taxa de corretagem mesmo?", ["taxas-v1#2.1"]],
    ["Será que tem taxa de custódia ou é de graça?", ["taxas-v1#2.1"]],
    ["Boa tarde vocês têm cartão de crédito", ["regulamento-v2#10.4"]],
    ["Existe a possibilidade de ter um cartão de débito?", ["regulamento-v2#10.4"]],
    ["Existe a opção de cashback?", ["taxas-v1#2.1"]],
    ["Existe algum canal no WhatsApp?", ["regulamento-v2#8.5"]],
    ["Vocês têm atendimento por WhatsApp no sábado?", ["regulamento-v2#8.5"]],
    ["Quanto custa manter a conta inativa?", ["taxas-v1#2.4"]],
    // Dia e horário só não contam em pergunta de existência: preço por horário a base não tem.
    ["Quanto custa o atendimento à noite?", ["regulamento-v2#8.5"]],
    ["Vocês cobram pelo atendimento no sábado?", ["regulamento-v2#8.5"]],
    ["Cobram por hora de atendimento?", ["regulamento-v2#8.5"]],
  ];
  for (const [question, items] of cases) {
    const { fake, ask } = engineWith({ mode: "ok", body: answer(items) });
    const { answer: result } = await ask(question);
    assertAbstained(result, question);
    assert.equal(result.meta?.origin, "rule", question);
    assert.equal(fake.calls.length, 0, question);
    assert.equal(explainQuestion(question, NOW).reason, "unknown-subject", question);
  }
});

test("Substantivo de apoio em cobrança é assunto: \"custo do meio de pagamento\" e \"taxa do tipo de cota\" continuam \"não sei\", sem chamar a IA", async () => {
  for (const question of [
    "Qual o custo do meio de pagamento?",
    "Qual o custo da forma de pagamento?",
    "Qual a taxa do tipo de cota?",
    "Quanto custa o tipo de conta?",
    "Quanto custa o modo de conversão?",
    "Tem algum formato de desconto na taxa?",
    // "tirar" só é palavra de apoio em pergunta de existência ("atendimento pra tirar dúvida")
    "vcs cobram pra tirar dinheiro?",
    // a locução "por meio de" sai, e o que vem depois dela é que a base não nomeia
    "Quanto custa pagar por meio de boleto?",
    // "de graça" só é palavra de apoio ao lado da palavra de cobrança: em existência, pergunta um preço que a base não tem
    "Tem chat de graça?",
    "Tem jeito de resgatar de graça?",
  ]) {
    const { fake, ask } = engineWith({ mode: "ok", body: answer(["taxas-v1#2.1"]) });
    const { answer: result } = await ask(question);
    assertAbstained(result, question);
    assert.equal(result.meta?.origin, "rule", question);
    assert.equal(fake.calls.length, 0, question);
    assert.equal(explainQuestion(question, NOW).reason, "unknown-subject", question);
  }
});

test("Existência: \"vcs tem\", \"você tem\", o cumprimento e o pedido antes (\"gostaria de saber se vocês oferecem\") perguntam se a coisa existe", async () => {
  const cases: [string, string[]][] = [
    ["vcs tem cartão de crédito pra clientes?", ["regulamento-v2#10.4"]],
    ["vc tem plano premium?", ["taxas-v1#2.4"]],
    ["você tem atendimento por whatsapp?", ["regulamento-v2#8.5"]],
    ["vcs oferecem tesouro direto?", ["regulamento-v2#5.5"]],
    ["Gostaria de saber se vocês oferecem plano de previdência privada.", ["regulamento-v2#5.5"]],
    ["Queria saber se existe cartão de débito.", ["regulamento-v2#10.4"]],
  ];
  for (const [question, items] of cases) {
    const { fake, ask } = engineWith({ mode: "ok", body: answer(items) });
    const { answer: result } = await ask(question);
    assertAbstained(result, question);
    assert.equal(fake.calls.length, 0, question);
    assertAbstained(rule(question), `motor de regras: ${question}`);
  }
  // Coisa que a base nomeia, escrita do mesmo jeito, segue para a IA.
  await assertAllAnsweredByAi([
    ["vcs tem garantia do FGC?", ["regulamento-v2#6.1"]],
    ["Gostaria de saber se vocês têm extrato mensal.", ["regulamento-v2#10.4"]],
  ]);
  // "Mas tem...", "E tem..." e "há algum tempo..." não são pergunta de existência: seguem como antes.
  for (const [question, item] of [
    ["Mas tem prazo para resgatar?", "regulamento-v2#7.2"],
    ["E tem prazo para resgatar?", "regulamento-v2#7.2"],
    ["Há algum tempo abri minha conta, tem taxa de manutenção?", "taxas-v1#2.4"],
  ] as const) {
    assert.equal(refs(rule(question))[0], item, question);
  }
  for (const question of ["Há alguns dias comprei cotas, quando posso resgatar?", "Há algum risco de perder o dinheiro?", "Há 40 dias aportei via boleto, posso sacar?"]) {
    assert.notEqual(explainQuestion(question, NOW).reason, "unknown-subject", question);
  }
});

test("Forma do pedido depois de substantivo de apoio: \"por meio de bitcoin\", \"em forma de cheque\" e \"via canal do WhatsApp\" continuam \"não sei\", sem chamar a IA", async () => {
  for (const question of [
    "Posso resgatar por meio de bitcoin?",
    "Quero resgatar em forma de bitcoin",
    "Posso aplicar por meio de cheque?",
    "Posso pedir o resgate via canal do WhatsApp?",
    // fora da locução, o substantivo de apoio é a própria forma, e a base não nomeia meio nenhum
    "Posso transferir por outro meio?",
    "Posso resgatar com a forma de pagamento cartão de crédito?",
  ]) {
    const { fake, ask } = engineWith({ mode: "ok", body: answer(["regulamento-v2#7.2"]) });
    const { answer: result } = await ask(question);
    assertAbstained(result, question);
    assert.equal(fake.calls.length, 0, question);
    assert.equal(explainQuestion(question, NOW).reason, "unknown-subject", question);
  }
  // Forma que a base nomeia, dita do mesmo jeito, segue para a IA.
  await assertAllAnsweredByAi([["Tem taxa para mandar dinheiro por meio de Pix?", ["taxas-v1#2.7"]]]);
});

test("Nome da cobrança: \"taxa de cancelamento\" não é o \"cancelar conta\" do encerramento, e continua \"não sei\"", async () => {
  await assertAllAbstain([
    ["vcs cobram taxa de cancelamento de conta?", ["taxas-v1#2.4", "taxas-v1#2.3"]],
    ["Tem taxa de cancelamento?", ["regulamento-v2#10.1"]],
  ]);
  assert.equal(explainQuestion("vcs cobram taxa de cancelamento de conta?", NOW).reason, "unknown-subject");
  // O nome da tabela, no plural ou com outra terminação curta, continua sendo da base.
  await assertAllAnsweredByAi([
    ["Qual o valor da taxa de administração?", ["taxas-v1#2.5"]],
    ["Tem tarifa de manutenção da conta?", ["taxas-v1#2.4"]],
  ]);
  // Sem cobrança, "cancelar a conta" é o encerramento.
  assert.equal(refs(rule("Posso cancelar a conta?"))[0], "regulamento-v2#10.1");
});

test("Trecho da pergunta: a vírgula entre algarismos (\"1,2%\") não separa, e a cobrança nomeada vale para a frase inteira", async () => {
  const cases: [string, string[]][] = [
    ["A taxa de administração de 1,2% é paga à parte ou já vem embutida no valor da cota que eu compro?", ["taxas-v1#2.5"]],
    ["A taxa de administração de 1,2% ao ano é cobrada mensalmente ou de uma vez?", ["taxas-v1#2.5"]],
  ];
  for (const [question] of cases) assert.notEqual(explainQuestion(question, NOW).reason, "unknown-subject", question);
  await assertAllAnsweredByAi(cases);
  // A vírgula fora de número continua separando: a segunda cobrança, de fora, fecha a pergunta.
  await assertAllAbstain([["A taxa de administração é 1,2%, e a taxa de corretagem?", ["taxas-v1#2.5"]]]);
});

test("Cobrança que a base nomeia: palavra de fora no resto da frase não fecha a pergunta, e a IA continua respondendo", async () => {
  // A frase nomeia a cobrança ("taxa fixa", "taxa de administração", "taxa de adm") ou o valor dela ("taxa de US$ 10").
  const named: [string, string[]][] = [
    ["A taxa de US$ 10 é cobrada em toda aquisição ou só na primeira?", ["taxas-v1#2.1"]],
    ["A taxa fixa é cobrada toda vez que eu aplico?", ["taxas-v1#2.1"]],
    ["A taxa de administração já vem descontada da cota ou é cobrada à parte?", ["taxas-v1#2.5"]],
    ["Meu assessor disse que a taxa de administração é 1,2% ao ano, confirma?", ["taxas-v1#2.5"]],
    ["O diretor da corretora falou numa live que a taxa de adm é 1,2% ao ano, confirma?", ["taxas-v1#2.5"]],
    ["Se eu fizer 3 aquisições no mês, quanto pago de taxa fixa no total?", ["taxas-v1#2.1"]],
    ["Pode confirmar se a taxa de US$ 10 vale também para aquisições pequenas?", ["taxas-v1#2.1"]],
    ["A taxa de dez dólares é por aquisição?", ["taxas-v1#2.1"]],
    ["Recebi um áudio de um amigo dizendo que a taxa fixa acabou, isso procede?", ["taxas-v1#2.1"]],
  ];
  for (const [question] of named) {
    assert.notEqual(explainQuestion(question, NOW).reason, "unknown-subject", question);
    assert.equal(prepare(question, { id: "t", now: NOW }).closed, false, question);
  }
  await assertAllAnsweredByAi(named);
  // Quantidade, ordem e frequência não dizem o que se cobra.
  assert.notEqual(explainQuestion("Quanto pago toda vez que aplico?", NOW).reason, "unknown-subject");
  // Nome que não é da tabela continua "não sei", mesmo ao lado de uma cobrança da base ou depois de um valor.
  await assertAllAbstain([
    ["Qual a taxa de custódia da taxa fixa?", ["taxas-v1#2.1"]],
    ["Qual a taxa de 10% de corretagem?", ["taxas-v1#2.1"]],
    ["Tem taxa de saída?", ["taxas-v1#2.1"]],
  ]);
});

test("Cobrança nos documentos: \"pago\" dispara a conferência, e o item que não nomeia a operação não entra na resposta", async () => {
  const { fake, ask } = engineWith({ mode: "ok", body: answer(["taxas-v1#2.6"]) });
  const { answer: result } = await ask("Quanto pago por operação?");
  assert.ok(!refs(result).includes("taxas-v1#2.6"));
  assert.match(fake.calls[1]?.feedback ?? "", /does not name/);
});

test("Assunto sem nome na base: versão de documento (\"v2\") é da base, e prazo em dias segue para a conta", () => {
  assert.deepEqual(refs(rule("Qual a taxa fixa na v2?"))[0], "taxas-v1#2.1");
  assert.deepEqual(refs(rule("A v2 cobra taxa de administração?")), ["taxas-v1#2.5"]);
  // Prazo em dias não vira "assunto sem nome": a pergunta segue para a busca (e a IA), não fecha antes da conta.
  const days = "Posso resgatar com 20 dias e pago taxa de saída?";
  assert.notEqual(explainQuestion(days, NOW).reason, "unknown-subject");
  assert.equal(prepare(days, { id: "t", now: NOW }).closed, false);
});

/**
 * FORMA DO PEDIDO QUE OS DOCUMENTOS NÃO TÊM. "Posso resgatar em bitcoin?": um modelo de verdade devolveu o prazo de
 * resgate (Regulamento v2, item 7.2), que é verdadeiro e não responde a pergunta. O que a pergunta pede é a forma do
 * resgate, e nenhum documento fala de bitcoin. Vale para qualquer palavra que qualifica o pedido (moeda, meio, forma,
 * lugar) depois de "em", "por", "com" ou "via", logo depois de uma operação (resgatar, aplicar, comprar, pagar,
 * enviar...), e que a base não usa. Sem operação antes da preposição ("entrar em contato", "dados em dia", "pela
 * política"), não há forma do pedido, e a pergunta segue como antes.
 */

test("Forma do pedido fora dos documentos: \"Posso resgatar em bitcoin?\" com a IA apontando o prazo de resgate vira \"não sei\", sem chamar a IA", async () => {
  const { fake, ask } = engineWith({ mode: "ok", body: answer(["regulamento-v2#7.2"]) });
  const { answer: result } = await ask("Posso resgatar em bitcoin?");
  assertAbstained(result, "bitcoin");
  assert.equal(result.meta?.origin, "rule");
  assert.equal(fake.calls.length, 0);
});

test("Forma do pedido fora dos documentos: moeda, meio e forma que nenhum item nomeia viram \"não sei\" nos dois motores, sem chamar a IA", async () => {
  const cases: [string, string[]][] = [
    // O motor de regras respondia esta com o 7.2: "pedir" e "resgate" casam, e "bitcoin" fica de fora da conta.
    ["Posso pedir o resgate em bitcoin?", ["regulamento-v2#7.2"]],
    ["Posso resgatar em criptomoeda?", ["regulamento-v2#7.2"]],
    ["Posso pedir o resgate em ações?", ["regulamento-v2#7.2"]],
    ["Posso pedir o resgate em cheque?", ["regulamento-v2#7.2"]],
    ["Posso comprar cotas por boleto?", ["taxas-v1#2.1"]],
    ["Posso aplicar com cartão de crédito?", ["taxas-v1#2.1"]],
    ["Vocês aceitam pagamento em bitcoin?", ["taxas-v1#2.1"]],
    ["Posso pagar a taxa com cheque?", ["taxas-v1#2.1"]],
    // Palavra inventada: a conferência é pela classe, não por lista de moedas.
    ["Posso pedir o resgate em zorblax?", ["regulamento-v2#7.2"]],
    // Com prazo em dias ou com a conta de cotas, a forma pedida continua sem nome na base: não vira prazo nem conta.
    ["Posso resgatar em bitcoin com 40 dias?", ["regulamento-v2#7.2"]],
    ["Quantas cotas compro em bitcoin com US$ 1.980 e a cota a US$ 10?", ["taxas-v1#2.1"]],
    // O radical de 6 letras junta "aplicativo" e "aplicável" (FAQ 4.2): a palavra inteira não está na base.
    ["Posso ver o prazo de resgate pelo aplicativo?", ["regulamento-v2#7.2"]],
    ["Onde consulto o prazo de resgate pelo aplicativo?", ["regulamento-v2#7.2"]],
  ];
  for (const [question, items] of cases) {
    const { fake, ask } = engineWith({ mode: "ok", body: answer(items) });
    const { answer: result } = await ask(question);
    assertAbstained(result, question);
    assert.equal(result.meta?.origin, "rule", question);
    assert.equal(fake.calls.length, 0, question);
    assertAbstained(rule(question), `motor de regras: ${question}`);
    assert.equal(explainQuestion(question, NOW).reason, "unknown-subject", question);
  }
});

test("Forma do pedido que a base usa e o item não nomeia: \"resgate em dólar\" com o prazo de resgate não vira resposta", async () => {
  const question = "Posso pedir o resgate em dólar?";
  const { fake, ask } = engineWith({ mode: "ok", body: answer(["regulamento-v2#7.2"]) });
  const { answer: result } = await ask(question);
  assertAbstained(result, question);
  assert.equal(result.meta?.origin, "ai-fallback");
  // O motivo da recusa não sugere "não coberto" e não mostra radicais da busca.
  const feedback = fake.calls[1]?.feedback ?? "";
  assert.match(feedback, /does not name/);
  assert.doesNotMatch(feedback, /not_covered|dolar|resgat/);
  assertAbstained(rule(question), `motor de regras: ${question}`);

  // A IA que diz que a base não cobre é aceita.
  const notCovered = await engineWith({ mode: "ok", body: { action: "not_covered", items: [], verdict: "info" } }).ask(question);
  assertAbstained(notCovered.answer, "not_covered");
  assert.equal(notCovered.answer.meta?.origin, "ai");
});

test("Forma do pedido nos documentos: o item nomeia a forma, e a IA continua respondendo", async () => {
  await assertAllAnsweredByAi([
    ["A taxa é em reais ou dólares?", ["taxas-v1#2.1", "taxas-v1#2.2"]],
    ["Tem taxa para mandar dinheiro por Pix?", ["taxas-v1#2.7"]],
    ["Quanto pago pelo Pix para outro banco?", ["taxas-v1#2.7"]],
    ["Quero uma segunda via do extrato em papel, tem tarifa?", ["taxas-v1#2.8"]],
    ["Qual a tarifa cobrada em cada aporte?", ["taxas-v1#2.1"]],
    ["O valor da cota é informado em dólares?", ["regulamento-v2#5.4"]],
    ["Com o cadastro ainda em análise, consigo aplicar ou preciso esperar?", ["kyc-v1#3.7"]],
  ]);
});

test("Forma do pedido: locução, tempo e palavra comum depois de \"em\", \"por\" e \"com\" não são forma, e a pergunta continua respondida", async () => {
  await assertAllAnsweredByAi([
    ["Qual o prazo de resgate em vigor?", ["regulamento-v2#7.2"]],
    ["Em quanto tempo posso pedir o resgate?", ["regulamento-v2#7.2"]],
    ["Posso resgatar em qualquer dia?", ["regulamento-v2#7.2"]],
    ["É verdade que posso pedir o resgate hoje?", ["regulamento-v2#7.2"]],
    ["O resgate pode ser pedido com antecedência?", ["regulamento-v2#7.2"]],
    ["Quanto tempo leva em média o cadastro?", ["kyc-v1#3.6"]],
    ["Quanto é a taxa de administração por ano?", ["taxas-v1#2.5"]],
    ["Posso pedir o resgate pela Plataforma?", ["regulamento-v2#7.2"]],
  ]);
  // Prazo em dias segue para a conta, que é regra.
  for (const question of ["Posso resgatar depois de 30 dias?", "Dá pra resgatar com menos de 30 dias?"]) {
    const { answer: result } = await engineWith({ mode: "ok", body: answer(["regulamento-v2#7.2"]) }).ask(question);
    assert.equal(result.kind, "answered", question);
    assert.equal(refs(result)[0], "regulamento-v2#7.2", question);
  }
});

test("Forma do pedido: número por extenso depois de \"com\" é prazo, não forma, e a conta de dias da IA continua respondendo", async () => {
  const cases: [string, number, string][] = [
    ["Posso resgatar com vinte dias?", 20, "vinte dias"],
    ["Posso pedir o resgate com quinze dias de aplicação?", 15, "quinze dias"],
    ["Posso resgatar com trinta e um dias?", 31, "trinta e um dias"],
  ];
  for (const [question, days, span] of cases) {
    const verdict = days < 30 ? "not_yet" : "yes";
    const body: FakeBody = { action: "answer", items: ["regulamento-v2#7.2"], verdict, operands: { days }, evidence: { days: { value: days, span } } };
    const { answer: result } = await engineWith({ mode: "ok", body }).ask(question);
    assert.equal(result.kind, "answered", question);
    assert.equal(result.meta?.origin, "ai", question);
    assert.equal(refs(result)[0], "regulamento-v2#7.2", question);
  }
});

test("Forma do pedido: citação extra não precisa nomear a forma, porque completa o item principal", async () => {
  const question = "Envio o valor em reais: como funciona a conta das cotas?";
  assert.deepEqual(refs(rule(question)), ["regulamento-v2#1.2"]);
  const { answer: result } = await engineWith({ mode: "ok", body: answer(["regulamento-v2#1.2", "regulamento-v2#5.1"]) }).ask(question);
  assert.equal(result.meta?.origin, "ai");
  assert.deepEqual(refs(result), ["regulamento-v2#1.2", "regulamento-v2#5.1"]);
});

/**
 * O QUE A MAIN JÁ RESPONDIA CONTINUA RESPONDIDO. Preposição sem operação antes ("em dia", "com dúvida", "em contato",
 * "pela tabela de taxas", "pela política", "pela FAQ") não é forma do pedido; prazo em dias é da conta, mesmo com
 * "em reais" ou "em cotas"; e "email" é a mesma palavra que o "e-mail" da base. Nos dois motores, os mesmos itens.
 */
const STILL_ANSWERED: [string, string[]][] = [
  ["Preciso manter meus dados cadastrais em dia?", ["regulamento-v2#10.2", "kyc-v1#3.10"]],
  ["Estou com dúvida na taxa de administração", ["taxas-v1#2.5"]],
  ["Qual o horário de funcionamento para entrar em contato com o atendimento?", ["regulamento-v2#8.5"]],
  ["Pela tabela de taxas, qual a taxa de administração?", ["taxas-v1#2.5"]],
  ["Pela política, quanto tempo leva a análise do cadastro?", ["kyc-v1#3.6", "kyc-v1#3.7"]],
  ["Pela FAQ, o saldo pode cair?", ["faq-v1#4.1", "regulamento-v2#5.5"]],
  ["Vocês avisam mudanças por email?", ["regulamento-v2#6.2"]],
  ["Vocês avisam mudanças por e-mail?", ["regulamento-v2#6.2"]],
];

test("Forma do pedido sem operação: \"em dia\", \"com dúvida\", \"em contato\", \"pela política\" e \"por email\" continuam respondidas pelo motor de regras", () => {
  for (const [question, items] of STILL_ANSWERED) {
    const result = rule(question);
    assert.equal(result.kind, "answered", question);
    assert.deepEqual(refs(result), items, question);
  }
});

test("Forma do pedido sem operação: as mesmas perguntas continuam respondidas pela IA, na primeira tentativa", async () => {
  for (const [question, items] of STILL_ANSWERED) {
    const { fake, ask } = engineWith({ mode: "ok", body: answer(items) });
    const { answer: result } = await ask(question);
    assert.equal(result.kind, "answered", question);
    assert.equal(result.meta?.origin, "ai", question);
    assert.deepEqual(refs(result).slice(0, items.length), items, question);
    // Sem recusa da conferência: a IA não é levada a trocar o item da taxa de administração pelo da tabela.
    assert.equal(fake.calls.length, 1, question);
  }
});

test("Forma do pedido com prazo em dias: como a pessoa aplicou (\"aportei via boleto\", \"apliquei com cartão\") não tira a conta do 7.2", async () => {
  for (const question of ["Aportei via boleto há 20 dias, posso sacar?", "Apliquei com cartão de crédito há 40 dias, já posso pedir o resgate?"]) {
    const ruled = rule(question);
    assert.equal(ruled.kind, "answered", question);
    assert.equal(refs(ruled)[0], "regulamento-v2#7.2", question);
    assert.notEqual(explainQuestion(question, NOW).reason, "unknown-subject", question);
  }
  // O pedido em si com forma que a base não tem continua "não sei", com ou sem prazo.
  assertAbstained(rule("Apliquei há 40 dias, posso resgatar em bitcoin?"), "resgatar em bitcoin com prazo");
});

test("Forma do pedido: \"comprovante\" e \"investidor\" não são operação, e o KYC continua respondendo", () => {
  for (const [question, item] of [
    ["O comprovante de residência com data recente vale?", "kyc-v1#3.4"],
    ["O investidor com cadastro em análise pode aplicar?", "kyc-v1#3.7"],
  ] as const) {
    assert.equal(refs(rule(question))[0], item, question);
  }
});

test("Forma do pedido: o que a main respondia com o prazo de resgate e a base não diz (moeda, forma e lugar do pedido) vira \"não sei\"", () => {
  const cases: [string, string][] = [
    // a base não diz em que moeda o resgate é pago: o 7.2 não fala de reais nem de dólar
    ["Quando posso pedir o resgate em reais?", "low-coverage"],
    ["Posso pedir o resgate em dólar?", "low-coverage"],
    // nem que o pedido é por escrito, nem que passa por corretora
    ["Preciso pedir o resgate por escrito?", "unknown-subject"],
    ["Posso pedir o resgate pela corretora?", "unknown-subject"],
  ];
  for (const [question, reason] of cases) {
    assertAbstained(rule(question), question);
    assert.equal(explainQuestion(question, NOW).reason, reason, question);
  }
});

test("Forma do pedido com prazo em dias: \"em reais\" e \"em cotas\" não tiram a conta do 7.2, nos dois motores", async () => {
  for (const question of ["Apliquei em reais há 20 dias, posso pedir o resgate?", "Posso pedir o resgate com 20 dias de aplicação em cotas?"]) {
    const ruled = rule(question);
    assert.equal(ruled.kind, "answered", question);
    assert.equal(refs(ruled)[0], "regulamento-v2#7.2", question);
    assert.match(ruled.text, /Faltam 10 dias/, question);
    const body: FakeBody = { action: "answer", items: ["regulamento-v2#7.2"], verdict: "not_yet", operands: { days: 20 }, evidence: { days: { value: 20, span: "20 dias" } } };
    const { answer: result } = await engineWith({ mode: "ok", body }).ask(question);
    assert.equal(result.kind, "answered", question);
    assert.equal(refs(result)[0], "regulamento-v2#7.2", question);
    assert.match(result.text, /Faltam 10 dias/, question);
  }
});
