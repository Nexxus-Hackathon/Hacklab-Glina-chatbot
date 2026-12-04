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
