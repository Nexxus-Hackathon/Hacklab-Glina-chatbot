import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { BadRequestException, Logger, NotFoundException } from "@nestjs/common";
import { exampleDocumentTexts as sourceDocuments, exampleItems } from "@app/contract";
import { DevController, DocumentsController, HealthController, ItemsController } from "./controllers";
import { MemoryItemsStore } from "./items.store";
import { askController } from "./testing";

afterEach(() => {
  delete process.env.DEV_ROUTES;
});

test("health diz onde os dados ficam", () => {
  assert.deepEqual(new HealthController(new MemoryItemsStore()).health(), { ok: true, data: "memory" });
});

test("cria item, lista do mais novo para o mais antigo e marca como feito", async () => {
  const items = new ItemsController(new MemoryItemsStore());
  const created = await items.create({ title: "  Novo  ", description: "x" });
  assert.equal(created.title, "Novo");
  assert.equal(created.status, "open");
  assert.equal((await items.list())[0].id, created.id);
  assert.equal((await items.update(created.id, { status: "done" })).status, "done");
});

test("pedido torto responde 400, e id que não existe responde 404", async () => {
  const items = new ItemsController(new MemoryItemsStore());
  assert.throws(() => items.create({}), BadRequestException);
  assert.throws(() => items.create("texto"), BadRequestException);
  assert.throws(() => items.create({ title: "x".repeat(121) }), BadRequestException);
  await assert.rejects(items.update(exampleItems[0].id, { status: "talvez" }), BadRequestException);
  await assert.rejects(items.update("nao-existe", { status: "done" }), NotFoundException);
});

test("rotas de demo: seed não duplica, reset volta ao exemplo, DEV_ROUTES=0 desliga", async () => {
  const store = new MemoryItemsStore([]);
  const dev = new DevController(store);
  assert.deepEqual(await dev.seed(), { added: exampleItems.length });
  assert.deepEqual(await dev.seed(), { added: 0 });
  await store.create({ title: "extra" });
  await dev.reset();
  assert.equal((await store.list()).length, exampleItems.length);

  process.env.DEV_ROUTES = "0";
  await assert.rejects(dev.seed(), NotFoundException);
  await assert.rejects(dev.reset(), NotFoundException);
});

test("GET documents: as 5 pastas na ordem", () => {
  const documents = new DocumentsController().list();
  assert.deepEqual(
    documents.map((d) => d.id),
    ["regulamento-v1", "regulamento-v2", "faq-v1", "taxas-v1", "kyc-v1"],
  );
  for (const doc of documents) assert.equal("clauses" in doc, false);
  // Cópia: mexer na resposta não muda a mesa das próximas.
  documents[0].title = "mexido";
  assert.equal(new DocumentsController().list()[0].title, "Regulamento");
});

test("POST ask: corpo torto dá 400; pergunta com espaços volta aparada; id é uuid", async () => {
  const ask = askController();
  await assert.rejects(ask.ask({}), BadRequestException);
  await assert.rejects(ask.ask("texto"), BadRequestException);
  await assert.rejects(ask.ask({ question: "   " }), BadRequestException);
  await assert.rejects(ask.ask({ question: "x".repeat(501) }), BadRequestException);
  await assert.rejects(ask.ask({ question: "Qual o prazo?", referenceDate: "2026-02-30" }), BadRequestException);
  const answer = await ask.ask({ question: "  Quanto custa cada operação?  " });
  assert.equal(answer.question, "Quanto custa cada operação?");
  assert.match(answer.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual((await ask.ask({ question: "Quanto custa cada operação?" })).id, answer.id);
  assert.ok(!Number.isNaN(Date.parse(answer.createdAt)));
});

test("POST ask: pílula do resgate com 20 dias responde citando reg v2 7.2", async () => {
  const answer = await askController().ask({ question: "Posso pedir o resgate com 20 dias?" });
  assert.equal(answer.kind, "answered");
  assert.equal(answer.text, "Ainda não. Faltam 10 dias para poder pedir o resgate.");
  assert.equal(answer.citations[0]?.documentId, "regulamento-v2");
  assert.equal(answer.citations[0]?.section, "7.2");
  const clause = sourceDocuments.find((d) => d.id === "regulamento-v2")?.clauses.find((c) => c.section === "7.2");
  assert.equal(answer.citations[0]?.quote, clause?.text);
  assert.deepEqual(answer.citations[0]?.previous, { version: "v1", text: "60 dias", archivedOn: "2026-02-28" });
});

const refs = (answer: { citations: { documentId: string; section: string }[] }): string[] =>
  answer.citations.map((c) => `${c.documentId}#${c.section}`);

test("POST ask: resposta com mais de um trecho vem com o principal primeiro", async () => {
  const answer = await askController().ask({ question: "Quanto pago para sacar em reais?" });
  assert.equal(answer.kind, "answered");
  assert.deepEqual(refs(answer), ["taxas-v1#2.3", "taxas-v1#2.1", "taxas-v1#2.2"]);
  assert.equal("timeline" in answer, false);
});

test("POST ask: pergunta com data de aplicação traz a linha do tempo e a regra de transição", async () => {
  const answer = await askController().ask({ question: "Apliquei em 15/02/2026, quando posso pedir o resgate?" });
  assert.equal(answer.kind, "answered");
  assert.equal(answer.text, "A partir de 16/04/2026.");
  assert.deepEqual(refs(answer).slice(0, 2), ["regulamento-v2#7.4", "regulamento-v1#7.2"]);
  assert.deepEqual(
    answer.timeline?.map((step) => step.date),
    ["2026-02-15", "2026-04-16", "2026-04-23"],
  );
});

test("POST ask: assunto divergente é abstenção sem citação, e o registro diz o motivo do encaminhamento", async () => {
  const logged: string[] = [];
  const spy = mock.method(Logger.prototype, "log", (message: unknown) => {
    logged.push(String(message));
  });
  try {
    const ask = askController();
    const divergent = await ask.ask({ question: "Qual o valor mínimo para investir?" });
    assert.equal(divergent.kind, "abstained");
    assert.deepEqual(divergent.citations, []);
    assert.match(divergent.text, /dizem coisas diferentes sobre a aplicação mínima/);
    await ask.ask({ question: "Quanto vou pagar de imposto de renda?" });
  } finally {
    spy.mock.restore();
  }
  // cada encaminhamento sai com o protocolo que a resposta leva em `handoff`
  assert.equal(logged.length, 2);
  assert.match(logged[0], /^handoff LINA-[2-9A-HJ-NP-Z]{6} \(documentos divergentes\) "[0-9a-f-]{36}": "Qual o valor mínimo para investir\?"$/);
  assert.match(logged[1], /^handoff LINA-[2-9A-HJ-NP-Z]{6} \(fora dos documentos\) "[0-9a-f-]{36}": "Quanto vou pagar de imposto de renda\?"$/);
});
