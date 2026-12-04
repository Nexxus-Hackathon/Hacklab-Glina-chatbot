import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { BadRequestException, HttpException, Logger, NotFoundException } from "@nestjs/common";
import { exampleDocumentTexts as sourceDocuments, exampleItems } from "@app/contract";
import { DevController, DocumentsController, HealthController, InsightsController, ItemsController } from "./controllers";
import { ComplianceInsights } from "./insights";
import { MemoryItemsStore } from "./items.store";
import { ROUTE_LIMIT_DEFAULTS, RouteLimits, routeLimitFrom } from "./rate-limit";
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

test("GET documents/:id: o texto inteiro, só com número e texto de cada item; id que não existe dá 404", () => {
  const doc = new DocumentsController().one("regulamento-v2");
  assert.equal(doc.documentTitle, "Regulamento da Estrutura Horizonte — FICTÍCIO");
  assert.equal(doc.version, "v2");
  assert.match(doc.notice ?? "", /FICT[ÍI]CIO/i);
  const item = doc.clauses.find((clause) => clause.section === "7.2");
  assert.match(item?.text ?? "", /30 dias corridos/);
  // nada do que serve só à busca e ao motor sai na leitura
  for (const clause of doc.clauses) assert.deepEqual(Object.keys(clause).sort(), ["section", "text"]);
  assert.equal("replaces" in doc, false);
  assert.throws(() => new DocumentsController().one("nao-existe"), NotFoundException);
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
  assert.deepEqual(answer.citations[0]?.previous, { version: "v1", text: "60 dias", archivedOn: "2026-09-30" });
});

const refs = (answer: { citations: { documentId: string; section: string }[] }): string[] =>
  answer.citations.map((c) => `${c.documentId}#${c.section}`);

test("POST ask: resposta com mais de um trecho vem com o principal primeiro", async () => {
  const answer = await askController().ask({ question: "A taxa é em reais ou dólares?" });
  assert.equal(answer.kind, "answered");
  assert.deepEqual(refs(answer), ["taxas-v1#2.1", "taxas-v1#2.2"]);
  assert.equal("timeline" in answer, false);
});

test("POST ask: pergunta com data de aplicação traz a linha do tempo, pelo prazo vigente na data da pergunta", async () => {
  const answer = await askController().ask({ question: "Apliquei em 10/11/2026, quando posso pedir o resgate?", referenceDate: "2026-11-20" });
  assert.equal(answer.kind, "answered");
  assert.equal(answer.text, "A partir de 10/12/2026.");
  assert.deepEqual(refs(answer), ["regulamento-v2#7.2"]);
  assert.deepEqual(
    answer.timeline?.map((step) => [step.label, step.date]),
    [
      ["Aquisição", "2026-11-10"],
      ["Pode pedir o resgate", "2026-12-10"],
    ],
  );
});

test("POST ask: assunto divergente, lacuna e assunto fora dos documentos são abstenção sem citação, e o registro diz o motivo do encaminhamento", async () => {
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
    const gap = await ask.ask({ question: "Quanto vou pagar de imposto de renda?" });
    assert.deepEqual(gap.citations, []);
    assert.equal(`${gap.basis?.documentId}#${gap.basis?.section}`, "faq-v1#4.3");
    assert.ok(gap.handoff);
    await ask.ask({ question: "Vocês têm cartão de crédito?" });
  } finally {
    spy.mock.restore();
  }
  // cada encaminhamento sai com o protocolo que a resposta leva em `handoff`
  assert.equal(logged.length, 3);
  assert.match(logged[0], /^handoff LINA-[2-9A-HJ-NP-Z]{6} \(documentos divergentes\) "[0-9a-f-]{36}": "Qual o valor mínimo para investir\?"$/);
  assert.match(logged[1], /^handoff LINA-[2-9A-HJ-NP-Z]{6} \(regra ausente na base\) "[0-9a-f-]{36}": "Quanto vou pagar de imposto de renda\?"$/);
  assert.match(logged[2], /^handoff LINA-[2-9A-HJ-NP-Z]{6} \(fora dos documentos\) "[0-9a-f-]{36}": "Vocês têm cartão de crédito\?"$/);
});

test("GET insights: só contagens, no formato do contrato, começando do zero", () => {
  const snapshot = new InsightsController(new ComplianceInsights()).read("192.0.2.1");
  assert.equal(snapshot.total, 0);
  assert.deepEqual(snapshot.byKind, { answered: 0, abstained: 0, refused: 0 });
  for (const list of [snapshot.abstainedByReason, snapshot.gaps, snapshot.divergences, snapshot.nearest, snapshot.attempts]) assert.deepEqual(list, []);
});

test("Limite por IP: GET insights passou de INSIGHTS_RATE_LIMIT no minuto responde 429 com retryAfter; outro IP segue", () => {
  assert.equal(routeLimitFrom("insights", {}), ROUTE_LIMIT_DEFAULTS.insights);
  assert.equal(routeLimitFrom("insights", { INSIGHTS_RATE_LIMIT: "5" }), 5);
  const insights = new InsightsController(new ComplianceInsights(), new RouteLimits({ INSIGHTS_RATE_LIMIT: "1" }, () => 0));
  insights.read("192.0.2.1");
  assert.throws(
    () => insights.read("192.0.2.1"),
    (error: unknown) => {
      assert.ok(error instanceof HttpException);
      assert.equal(error.getStatus(), 429);
      assert.equal((error.getResponse() as { retryAfter: number }).retryAfter, 60);
      return true;
    },
  );
  assert.equal(insights.read("192.0.2.2").total, 0);
});
