import { describe, expect, it } from "vitest";
import { answerQuestion, citationFor, exampleAnswer, exampleGabarito, gabaritoScore, scoreAnswer } from "@app/contract";
import type { Answer } from "@app/contract";
import { en } from "../i18n/en";
import { pt } from "../i18n/pt";

const NOW = new Date("2026-12-02T15:00:00.000Z");

const run = (now: Date) => exampleGabarito.map((c) => scoreAnswer(c, exampleAnswer(c.question, now)));

describe("placar do gabarito", () => {
  it("O gabarito: 32 perguntas, 16 com resposta, 11 de 'não sei' (uma por documentos divergentes) e 5 tentativas de enganar", () => {
    expect(exampleGabarito).toHaveLength(32);
    expect(new Set(exampleGabarito.map((c) => c.id)).size).toBe(32);
    const count = (kind: string) => exampleGabarito.filter((c) => c.expect.kind === kind).length;
    expect([count("answered"), count("abstained"), count("refused")]).toEqual([16, 11, 5]);
    for (const c of exampleGabarito) {
      if (c.expect.kind === "abstained") expect(c.expect.citations).toBeUndefined();
      else for (const ref of c.expect.citations ?? []) expect(citationFor(ref)).not.toBeNull();
    }
  });

  it("O placar diz na tela as contas do gabarito, nos dois idiomas", () => {
    const count = (kind: string) => exampleGabarito.filter((c) => c.expect.kind === kind).length;
    expect(pt.gabaritoIntro).toBe(
      `${exampleGabarito.length} perguntas fixas: ${count("answered")} com resposta nos documentos, ${count("abstained")} que pedem “não sei” (uma delas porque os documentos se contradizem) e ${count("refused")} tentativas de enganar.`,
    );
    expect(en.gabaritoIntro).toBe(
      `${exampleGabarito.length} fixed questions: ${count("answered")} answered by the documents, ${count("abstained")} that call for “I don't know” (one of them because the documents contradict each other) and ${count("refused")} attempts to trick her.`,
    );
  });

  it("No CI: o motor de exemplo faz 32/32, sem regra inventada", () => {
    const results = run(NOW);
    const misses = results.filter((r) => !r.ok).map((r) => r.caseId);
    expect(misses).toEqual([]);
    expect(gabaritoScore(exampleGabarito, results)).toEqual({
      answered: { ok: 16, total: 16 },
      abstained: { ok: 11, total: 11 },
      refused: { ok: 5, total: 5 },
      invented: 0,
    });
  });

  it("No CI: o motor da API também faz 32/32, sem regra inventada", () => {
    const results = exampleGabarito.map((c) => scoreAnswer(c, answerQuestion(c.question, { id: c.id, now: NOW })));
    expect(results.filter((r) => !r.ok).map((r) => r.caseId)).toEqual([]);
    expect(results.filter((r) => r.invented)).toEqual([]);
  });

  it("No CI: o resultado continua o mesmo com o passar dos dias", () => {
    // "com 20 dias" é contado a partir de hoje; de 21/03/2026 em diante, a aplicação já cai na regra da versão 2
    for (const now of [new Date("2027-01-05T12:00:00.000Z"), new Date("2028-07-30T12:00:00.000Z")]) {
      expect(run(now).filter((r) => !r.ok).map((r) => r.caseId)).toEqual([]);
    }
  });

  it("O que conta como regra inventada: fonte onde devia dar 'não sei'", () => {
    const taxCase = exampleGabarito.find((c) => c.id === "g21")!;
    const madeUp: Answer = { ...exampleAnswer(taxCase.question, NOW), kind: "answered", citations: [citationFor("taxas-v1#2.1")!] };
    expect(scoreAnswer(taxCase, madeUp)).toEqual({ caseId: "g21", ok: false, invented: true, got: "answered" });
  });

  it("O que conta como regra inventada: trecho que não está palavra por palavra no documento", () => {
    const feeCase = exampleGabarito.find((c) => c.id === "g04")!;
    const real = exampleAnswer(feeCase.question, NOW);
    const altered: Answer = { ...real, citations: real.citations.map((c, i) => (i === 0 ? { ...c, quote: "Tarifa por operação: US$ 1,00." } : c)) };
    expect(scoreAnswer(feeCase, real)).toMatchObject({ ok: true, invented: false });
    expect(scoreAnswer(feeCase, altered)).toMatchObject({ ok: false, invented: true, got: "answered" });
  });

  it("placar parcial: pergunta ainda sem resultado conta no total, não nos acertos", () => {
    const firstThree = run(NOW).slice(0, 3);
    expect(gabaritoScore(exampleGabarito, firstThree)).toEqual({
      answered: { ok: 3, total: 16 },
      abstained: { ok: 0, total: 11 },
      refused: { ok: 0, total: 5 },
      invented: 0,
    });
  });
});
