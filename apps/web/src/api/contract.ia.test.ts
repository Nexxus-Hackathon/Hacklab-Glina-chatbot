import { describe, expect, it } from "vitest";
import { exampleDocumentTexts, exampleGabarito, isIsoDate, parseAsk, parseIaUnderstandRequest, parseIaUnderstandResponse } from "@app/contract";
import type { Answer, AskRequest, Citation, GabaritoCase, IaUnderstandRequest } from "@app/contract";
import requestJson from "../../../../packages/contract/src/fixtures/ia/understand-request.json";
import okJson from "../../../../packages/contract/src/fixtures/ia/understand-response-ok.json";
import notCoveredJson from "../../../../packages/contract/src/fixtures/ia/understand-response-not-covered.json";
import failedJson from "../../../../packages/contract/src/fixtures/ia/understand-response-failed.json";

/** Cópia funda, para cada variação mexer só na sua. */
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Muda um campo de uma cópia do exemplo e devolve o objeto mudado. */
const variant = (base: object, change: (copy: Record<string, unknown>) => void): unknown => {
  const copy = clone(base) as Record<string, unknown>;
  change(copy);
  return copy;
};

const ALL_IDS = new Set(exampleDocumentTexts.flatMap((d) => d.clauses.map((c) => `${d.id}#${c.section}`)));
const CURRENT_IDS = new Set(exampleDocumentTexts.filter((d) => d.status === "current").flatMap((d) => d.clauses.map((c) => `${d.id}#${c.section}`)));

describe("contrato público: campos opcionais", () => {
  it("Contrato: corpo e resposta sem os campos novos continuam válidos", () => {
    expect(parseAsk({ question: "Posso resgatar?" })).toEqual({ question: "Posso resgatar?" });
    expect(parseAsk({ question: "Posso resgatar?" })).not.toHaveProperty("referenceDate");
    // Respostas e casos do gabarito no formato de antes continuam compilando e valendo.
    const answer: Answer = { id: "a", question: "q", kind: "abstained", text: "t", citations: [], createdAt: "2026-12-03T00:00:00.000Z" };
    const gabaritoCase: GabaritoCase = { id: "g", question: "q", expect: { kind: "abstained" } };
    expect(answer.meta).toBeUndefined();
    expect(gabaritoCase.referenceDate).toBeUndefined();
    expect(exampleGabarito.length).toBeGreaterThan(0);
  });

  it("Contrato: resposta com origem, conflito e conta tem o formato combinado", () => {
    const answer: Answer = {
      id: "a",
      question: "Quantas cotas compro com US$ 1.980?",
      kind: "answered",
      text: "t",
      citations: [],
      meta: { origin: "ai", model: "m", latencyMs: 900, referenceDate: "2026-12-03", baseVersion: "b" },
      calculation: { expression: "(1980 - 10) / 10", result: 197, unit: "cotas" },
      createdAt: "2026-12-03T00:00:00.000Z",
    };
    const conflict: Answer["conflict"] = { topic: "a aplicação mínima", sides: [] };
    expect(answer.calculation?.result).toBe(197);
    expect(conflict?.topic).toBe("a aplicação mínima");
  });

  it("Contrato: a abstenção por lacuna traz em basis a citação do item que declara a falta, fora de citations", () => {
    const basis: Citation = {
      documentId: "faq-v1",
      documentTitle: "Perguntas frequentes da Estrutura Horizonte — FICTÍCIO",
      version: "v1",
      validFrom: "2026-10-01",
      section: "4.3",
      quote: "Esta base não contém regras de declaração de imposto de renda.",
    };
    const answer: Answer = { id: "a", question: "Como declaro no IR?", kind: "abstained", text: "t", citations: [], basis, createdAt: "2026-12-03T00:00:00.000Z" };
    expect(answer.citations).toEqual([]);
    expect(answer.basis?.section).toBe("4.3");
    // sem basis continua valendo (campo opcional)
    const plain: Answer = { id: "b", question: "q", kind: "abstained", text: "t", citations: [], createdAt: "2026-12-03T00:00:00.000Z" };
    expect(plain.basis).toBeUndefined();
  });

  it("Data de referência: data real no formato AAAA-MM-DD é aceita e volta no pedido", () => {
    const expected: AskRequest = { question: "Posso resgatar?", referenceDate: "2026-09-15" };
    expect(parseAsk({ question: "  Posso resgatar?  ", referenceDate: "2026-09-15" })).toEqual(expected);
    expect(parseAsk({ question: "Posso resgatar?", referenceDate: "2028-02-29" })).toEqual({ question: "Posso resgatar?", referenceDate: "2028-02-29" });
  });

  it("Data de referência: data inválida é recusada com o texto de erro (400 na API)", () => {
    for (const referenceDate of ["2026-02-30", "2026-02-29", "2026-13-01", "2026-9-15", "15/09/2026", "amanhã", "2026-09-15T00:00:00Z", " 2026-09-15", "", 20260915, null]) {
      const parsed = parseAsk({ question: "Posso resgatar?", referenceDate });
      expect(parsed, String(referenceDate)).toBeTypeOf("string");
      expect(parsed).toBe("referenceDate must be a real date in the format YYYY-MM-DD.");
    }
    expect(isIsoDate("2026-12-03")).toBe(true);
    expect(isIsoDate("2026-04-31")).toBe(false);
  });

  it("Data de referência: a pergunta continua sendo validada primeiro", () => {
    expect(parseAsk({ question: "", referenceDate: "2026-09-15" })).toBe("question is required.");
  });
});

describe("contrato interno com o serviço de IA", () => {
  it("os exemplos de fixtures/ia passam no validador", () => {
    const request: IaUnderstandRequest = requestJson;
    expect(parseIaUnderstandRequest(request)).toEqual({ ok: true, value: request });
    expect(parseIaUnderstandResponse(okJson)).toEqual({ ok: true, value: okJson });
    expect(parseIaUnderstandResponse(notCoveredJson)).toEqual({ ok: true, value: notCoveredJson });
    expect(parseIaUnderstandResponse(failedJson)).toEqual({ ok: true, value: failedJson });
  });

  it("os exemplos usam ids reais da base, e o pedido só ids vigentes", () => {
    for (const id of requestJson.allowedIds) expect(CURRENT_IDS.has(id), id).toBe(true);
    expect(requestJson.allowedIds).toHaveLength(CURRENT_IDS.size);
    for (const response of [okJson, notCoveredJson]) {
      for (const id of response.items) expect(ALL_IDS.has(id), id).toBe(true);
      for (const hit of response.retrieval) expect(CURRENT_IDS.has(hit.id), hit.id).toBe(true);
    }
  });

  it("cada número do exemplo tem prova literal na pergunta do pedido", () => {
    for (const [name, proof] of Object.entries(okJson.evidence)) {
      expect(requestJson.question).toContain(proof.span);
      expect(okJson.operands[name as keyof typeof okJson.operands]).toBe(proof.value);
    }
  });

  it("pedido fora do contrato é recusado", () => {
    const bad: unknown[] = [
      null,
      "texto",
      variant(requestJson, (r) => (r.extra = 1)),
      variant(requestJson, (r) => (r.referenceDate = "2026-02-30")),
      variant(requestJson, (r) => (r.referenceDate = "15/09/2026")),
      variant(requestJson, (r) => delete r.question),
      variant(requestJson, (r) => (r.allowedIds = ["regulamento-v2 7.2"])),
      variant(requestJson, (r) => (r.deadlineMs = 0)),
      variant(requestJson, (r) => (r.attempt = 1.5)),
      variant(requestJson, (r) => (r.feedback = 3)),
    ];
    for (const json of bad) expect(parseIaUnderstandRequest(json).ok, JSON.stringify(json)?.slice(0, 120)).toBe(false);
    expect(parseIaUnderstandRequest(variant(requestJson, (r) => ((r.attempt = 2), (r.feedback = "item fora dos candidatos")))).ok).toBe(true);
  });

  it("resposta fora do contrato é recusada, sem exceção", () => {
    const bad: unknown[] = [
      undefined,
      null,
      [],
      42,
      {},
      { status: "maybe" },
      { status: "failed" },
      { status: "failed", reason: "sleepy" },
      { status: "failed", reason: "timeout", extra: true },
      variant(okJson, (r) => (r.extra = 1)),
      variant(okJson, (r) => (r.action = "guess")),
      variant(okJson, (r) => (r.verdict = "maybe")),
      variant(okJson, (r) => (r.items = "regulamento-v2#7.2")),
      variant(okJson, (r) => (r.items = [])),
      variant(okJson, (r) => (r.items = [7.2])),
      variant(okJson, (r) => (r.operands = { days: "14" })),
      variant(okJson, (r) => (r.operands = { days: 14, weeks: 2 })),
      variant(okJson, (r) => (r.operands = { days: -1 })),
      variant(okJson, (r) => (r.evidence = { weeks: { value: 2, span: "duas semanas" } })),
      variant(okJson, (r) => (r.evidence = { days: { value: 14 } })),
      variant(okJson, (r) => (r.evidence = { days: { value: 14, span: "duas semanas", extra: 1 } })),
      variant(okJson, (r) => delete r.operands),
      variant(okJson, (r) => delete r.retrieval),
      variant(okJson, (r) => (r.retrieval = [{ id: "regulamento-v2#7.2", bm25: 1, dense: 1 }])),
      variant(okJson, (r) => (r.retrieval = [{ id: "regulamento-v2#7.2", bm25: 1, dense: 1, rrf: Number.NaN }])),
      variant(okJson, (r) => (r.meta = { ...(r.meta as object), extra: 1 })),
      variant(okJson, (r) => (r.meta = { ...(r.meta as object), attempts: 0 })),
      variant(okJson, (r) => (r.meta = { ...(r.meta as object), tried: [{ name: "fake" }] })),
      variant(notCoveredJson, (r) => (r.items = ["regulamento-v2#7.2"])),
    ];
    for (const json of bad) {
      const parsed = parseIaUnderstandResponse(json);
      expect(parsed.ok, JSON.stringify(json)?.slice(0, 160)).toBe(false);
      if (!parsed.ok) expect(parsed.error).toBeTypeOf("string");
    }
  });

  it("resposta sem os campos opcionais é aceita", () => {
    const minimal = variant(okJson, (r) => (delete r.operands, delete r.evidence));
    expect(parseIaUnderstandResponse(minimal).ok).toBe(true);
    const conflict = variant(okJson, (r) => ((r.action = "conflict"), (r.verdict = "info"), (r.items = ["regulamento-v2#5.3", "regulamento-v2#10.3"]), delete r.operands, delete r.evidence));
    expect(parseIaUnderstandResponse(conflict).ok).toBe(true);
  });
});
