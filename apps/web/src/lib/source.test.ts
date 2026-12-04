import { describe, expect, it } from "vitest";
import type { Answer, Citation } from "@app/contract";
import { en } from "../i18n/en";
import { pt } from "../i18n/pt";
import { answerAsText, calculationLine, shortBase, sourceLine, traceParts } from "./source";

const cited: Citation = {
  documentId: "regulamento-v2",
  documentTitle: "Regulamento da Estrutura Horizonte — FICTÍCIO",
  version: "v2",
  validFrom: "2026-10-01",
  section: "7.2",
  quote: "O pedido de resgate pode ser apresentado a partir de 30 dias corridos após a aquisição.",
};

const base: Answer = {
  id: "a1",
  question: "Posso pedir resgate antes de 30 dias?",
  kind: "answered",
  text: "Não. O pedido de resgate só pode ser feito a partir de 30 dias corridos da aquisição.",
  citations: [cited],
  createdAt: "2026-12-04T12:00:00.000Z",
};

describe("sourceLine", () => {
  it("diz o documento, a versão e o item", () => {
    expect(sourceLine(pt, cited)).toBe("Regulamento da Estrutura Horizonte — FICTÍCIO, versão 2, item 7.2");
    expect(sourceLine(en, cited)).toBe("Regulamento da Estrutura Horizonte — FICTÍCIO, version 2, item 7.2");
  });
});

describe("calculationLine", () => {
  it("escreve a conta com o resultado e a unidade", () => {
    expect(calculationLine({ expression: "(1980 - 10) / 10", result: 197, unit: "cotas" }, "pt")).toBe("(1980 - 10) / 10 = 197 cotas");
  });
  it("não arredonda e usa a vírgula do idioma", () => {
    expect(calculationLine({ expression: "(1000 - 10) / 8", result: 123.75, unit: "cotas" }, "pt")).toBe("(1000 - 10) / 8 = 123,75 cotas");
    expect(calculationLine({ expression: "(1000 - 10) / 8", result: 123.75, unit: "cotas" }, "en")).toBe("(1000 - 10) / 8 = 123.75 cotas");
  });
});

describe("traceParts", () => {
  it("sem meta, não há rastro", () => {
    expect(traceParts(pt, undefined, "pt")).toEqual([]);
  });
  it("traz a data de referência, a base encurtada e a origem", () => {
    const meta = { origin: "rule" as const, referenceDate: "2026-12-04", baseVersion: "57d698c55ed9c2251896f2cdcb5d9ac7" };
    expect(traceParts(pt, meta, "pt")).toEqual(["Data de referência: 04/12/2026", "base 57d698c", "motor de regras"]);
    expect(shortBase(meta.baseVersion)).toBe("57d698c");
  });
  it("com IA, diz o modelo; data inválida fica de fora", () => {
    expect(traceParts(pt, { origin: "ai", model: "llama-3.3", referenceDate: "ontem" }, "pt")).toEqual(["IA, conferida pelo código (llama-3.3)"]);
  });
});

describe("answerAsText", () => {
  it("resposta com fonte: pergunta, resposta, fonte e trecho literal", () => {
    const text = answerAsText(pt, { ...base, meta: { origin: "rule", referenceDate: "2026-12-04" } }, "pt");
    expect(text.split("\n")).toEqual([
      "Pergunta: Posso pedir resgate antes de 30 dias?",
      "Resposta: Não. O pedido de resgate só pode ser feito a partir de 30 dias corridos da aquisição.",
      "Fonte: Regulamento da Estrutura Horizonte — FICTÍCIO, versão 2, item 7.2",
      `“${cited.quote}”`,
      "Data de referência: 04/12/2026 · motor de regras",
      pt.disclaimer,
    ]);
  });
  it("resposta com conta e linha do tempo leva as duas", () => {
    const text = answerAsText(pt, { ...base, calculation: { expression: "(1980 - 10) / 10", result: 197, unit: "cotas" }, timeline: [{ label: "Aquisição", date: "2026-11-10" }] }, "pt");
    expect(text).toContain("A conta: (1980 - 10) / 10 = 197 cotas");
    expect(text).toContain("10/11/2026: Aquisição");
  });
  it("“não sei” não leva fonte de resposta: vai o que a base diz, os lados e o protocolo", () => {
    const text = answerAsText(
      pt,
      {
        ...base,
        kind: "abstained",
        text: "Os documentos dizem coisas diferentes.",
        citations: [],
        basis: { ...cited, section: "4.3" },
        conflict: { topic: "a aplicação mínima", sides: [{ ...cited, section: "5.3", quote: "A" }, { ...cited, section: "10.3", quote: "B" }] },
        handoff: { protocol: "LINA-ABC234", createdAt: "2026-12-04T12:00:00.000Z" },
      },
      "pt",
    );
    expect(text).toContain("Resposta: Não sei. Os documentos dizem coisas diferentes.");
    expect(text).not.toContain("Fonte:");
    expect(text).toContain("O que a base diz: Regulamento da Estrutura Horizonte — FICTÍCIO, versão 2, item 4.3");
    expect(text).toContain("Trecho que diverge: Regulamento da Estrutura Horizonte — FICTÍCIO, versão 2, item 5.3\n“A”");
    expect(text).toContain("item 10.3\n“B”");
    expect(text).toContain("Protocolo LINA-ABC234");
  });
});
