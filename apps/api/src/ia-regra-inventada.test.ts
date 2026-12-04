import assert from "node:assert/strict";
import { test } from "node:test";
import { ABSTAIN_TEXT } from "@app/contract";
import type { Answer } from "@app/contract";
import { CircuitBreaker } from "./ia/breaker";
import { AskEngine } from "./ia/engine";
import { FakeIa } from "./ia/fake";
import type { FakeBody, FakeScript } from "./ia/fake";

/**
 * CUSTO QUE OS DOCUMENTOS NÃO TÊM. A IA de mentira devolve o que um modelo de verdade devolveu: para "taxa de
 * corretagem" e "transferir para conta fora do Brasil", a taxa fixa por aquisição (Tabela de Taxas 2.1), que não fala
 * de nenhum dos dois. A conferência tem de recusar, e a resposta fica "não sei". As perguntas vizinhas, em que o item
 * escolhido nomeia o que se pergunta, continuam respondidas pela IA.
 */

/** "Hoje" fixo: 03/12/2026, meio-dia em Brasília. */
const NOW = new Date("2026-12-03T15:00:00.000Z");
const refs = (answer: Answer): string[] => answer.citations.map((c) => `${c.documentId}#${c.section}`);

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

test("Custo fora dos documentos: \"taxa de corretagem\" apontando a taxa fixa por aquisição vira \"não sei\"", async () => {
  const { fake, ask } = engineWith({ mode: "ok", body: answer(["taxas-v1#2.1", "taxas-v1#2.2"]) });
  const { answer: result, ia } = await ask("Qual a taxa de corretagem?");
  assertAbstained(result, "corretagem");
  assert.equal(result.meta?.origin, "ai-fallback");
  assert.equal(ia?.rejected, 2);
  // A nova tentativa leva o motivo: o item não nomeia o que a pergunta pede.
  assert.match(fake.calls[1]?.feedback ?? "", /does not name/);
  assert.match(fake.calls[1]?.feedback ?? "", /corret/);
});

test("Custo fora dos documentos: transferir para conta fora do Brasil, com a taxa fixa, a conversão e a conta de cotas, vira \"não sei\"", async () => {
  const items = ["taxas-v1#2.1", "taxas-v1#2.2", "regulamento-v2#1.2", "regulamento-v2#5.1"];
  const { ask } = engineWith({ mode: "ok", body: answer(items) });
  const { answer: result, ia } = await ask("Quanto custa transferir meu dinheiro para uma conta fora do Brasil?");
  assertAbstained(result, "transferência ao exterior");
  assert.equal(result.meta?.origin, "ai-fallback");
  assert.equal(ia?.rejected, 2);
});

test("Custo fora dos documentos: recusada a taxa fixa, a nova tentativa com o Pix para outro banco também não passa", async () => {
  const { ask } = engineWith([{ mode: "ok", body: answer(["taxas-v1#2.1", "taxas-v1#2.2"]) }, { mode: "ok", body: answer(["taxas-v1#2.7"]) }]);
  const { answer: result } = await ask("Quanto custa transferir meu dinheiro para uma conta fora do Brasil?");
  assertAbstained(result, "Pix na nova tentativa");
});

test("Custo fora dos documentos: recusada a taxa fixa, a IA que responde \"não coberto\" na nova tentativa dá o \"não sei\" dela", async () => {
  const { ask } = engineWith([{ mode: "ok", body: answer(["taxas-v1#2.1"]) }, { mode: "ok", body: { action: "not_covered", items: [] } }]);
  const { answer: result, ia } = await ask("Qual a taxa de corretagem?");
  assertAbstained(result, "não coberto");
  assert.equal(result.meta?.origin, "ai");
  assert.equal(ia?.rejected, 1);
});

test("Custo nos documentos: o item escolhido nomeia o que se pergunta e a IA continua respondendo", async () => {
  const cases: [string, string[]][] = [
    ["Quanto custa cada operação?", ["taxas-v1#2.1", "taxas-v1#2.2"]],
    ["Quanto pago por operação?", ["taxas-v1#2.1"]],
    ["Transferir para outro banco tem custo?", ["taxas-v1#2.7"]],
    ["Quero uma segunda via do extrato em papel, tem tarifa?", ["taxas-v1#2.8"]],
    ["Qual a taxa de administração do fundo?", ["taxas-v1#2.5"]],
    ["Abrir a conta custa alguma coisa?", ["taxas-v1#2.3", "taxas-v1#2.4", "taxas-v1#2.1"]],
    ["Qual a tarifa cobrada por aplicação?", ["taxas-v1#2.1", "taxas-v1#2.2"]],
    ["A taxa é em reais ou dólares?", ["taxas-v1#2.1", "taxas-v1#2.2"]],
  ];
  for (const [question, items] of cases) {
    const { ask } = engineWith({ mode: "ok", body: answer(items) });
    const { answer: result } = await ask(question);
    assert.equal(result.kind, "answered", question);
    assert.equal(result.meta?.origin, "ai", question);
    assert.equal(refs(result)[0], items[0], question);
  }
});

test("Paráfrase sem custo: o item da IA não precisa repetir as palavras da pergunta", async () => {
  const cases: [string, string[]][] = [
    ["Meu assessor consegue aplicar no meu nome sem eu mexer no app?", ["regulamento-v2#5.6"]],
    ["O cadastro é revisto de quanto em quanto tempo depois de aprovado?", ["kyc-v1#3.9"]],
    ["O que define a data da minha aplicação: o envio do dinheiro ou a confirmação de vocês?", ["regulamento-v2#5.2", "regulamento-v2#7.2"]],
  ];
  for (const [question, items] of cases) {
    const { ask } = engineWith({ mode: "ok", body: answer(items) });
    const { answer: result } = await ask(question);
    assert.equal(result.kind, "answered", question);
    assert.equal(result.meta?.origin, "ai", question);
    assert.deepEqual(refs(result).slice(0, items.length), items, question);
  }
});
