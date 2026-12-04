import { describe, expect, it } from "vitest";
import { exampleDocuments, exampleInsights } from "@app/contract";
import type { Insights } from "@app/contract";
import { en } from "../i18n/en";
import { pt } from "../i18n/pt";
import { complianceQueue, itemName, labelOf, share, sumCounts } from "./insights";

const empty: Insights = {
  since: "2026-12-04T12:00:00.000Z",
  window: 1000,
  total: 0,
  byKind: { answered: 0, abstained: 0, refused: 0 },
  abstainedByReason: [],
  gaps: [],
  divergences: [],
  nearest: [],
  attempts: [],
};

describe("painel do compliance na tela", () => {
  it("Fila: lacunas, divergências e itens mais próximos numa lista só, do mais frequente para o menos", () => {
    const queue = complianceQueue(exampleInsights);
    expect(queue.map((entry) => [entry.kind, entry.key, entry.count])).toEqual([
      ["gap", "incomeTax", 3],
      ["gap", "exchangeRate", 2],
      ["divergent", "a aplicação mínima", 2],
      ["nearest", "taxas-v1#2.2", 2],
      ["gap", "settlement", 1],
      ["nearest", "kyc-v1#3.1", 1],
    ]);
  });

  it("Fila: a lacuna leva o item que declara a falta, e lacuna sem item declarado continua na fila", () => {
    const queue = complianceQueue({ ...exampleInsights, gaps: [{ id: "eligibility", topic: "idade mínima e quem pode participar", count: 4 }], divergences: [], nearest: [] });
    expect(queue).toEqual([{ kind: "gap", key: "eligibility", topic: "idade mínima e quem pode participar", basis: undefined, count: 4 }]);
    expect(complianceQueue(exampleInsights)[0]).toMatchObject({ kind: "gap", basis: "faq-v1#4.3" });
  });

  it("Fila: sem nenhum \"não sei\", a fila fica vazia; contagem zero não entra", () => {
    expect(complianceQueue(empty)).toEqual([]);
    expect(complianceQueue({ ...empty, nearest: [{ key: "kyc-v1#3.1", count: 0 }] })).toEqual([]);
  });

  it("Item pelo nome: título e versão vêm da lista de documentos", () => {
    expect(itemName("faq-v1#4.3", exampleDocuments)).toEqual({ title: "FAQ", version: "v1", section: "4.3" });
    expect(itemName("regulamento-v2#7.2", exampleDocuments)).toEqual({ title: "Regulamento", version: "v2", section: "7.2" });
  });

  it("Item pelo nome: documento desconhecido ou id fora do formato fica como veio", () => {
    expect(itemName("manual-v9#1.1", exampleDocuments)).toBeNull();
    expect(itemName("faq-v1", exampleDocuments)).toBeNull();
    expect(itemName("faq-v1#<b>", exampleDocuments)).toBeNull();
    expect(itemName("faq-v1#4.3", [])).toBeNull();
  });

  it("Parte do total: porcentagem inteira, e zero quando nada foi contado", () => {
    expect(share(27, 42)).toBe(64);
    expect(share(0, 42)).toBe(0);
    expect(share(3, 0)).toBe(0);
  });

  it("Rótulos: chave conhecida no idioma da tela, chave nova como veio", () => {
    expect(labelOf(pt.complianceReasons, "gap")).toBe(pt.complianceReasons.gap);
    expect(labelOf(en.complianceAttempts, "override")).toBe(en.complianceAttempts.override);
    expect(labelOf(pt.complianceReasons, "what-changed")).toBe("what-changed");
    expect(labelOf(pt.complianceReasons, "toString")).toBe("toString");
  });

  it("Rótulos: todo motivo, categoria, lacuna e divergência do exemplo tem texto nos dois idiomas", () => {
    for (const texts of [pt, en]) {
      for (const { key } of exampleInsights.abstainedByReason) expect(Object.hasOwn(texts.complianceReasons, key)).toBe(true);
      for (const { key } of exampleInsights.attempts) expect(Object.hasOwn(texts.complianceAttempts, key)).toBe(true);
      for (const { id } of exampleInsights.gaps) expect(Object.hasOwn(texts.complianceGapTopics, id)).toBe(true);
      for (const { key } of exampleInsights.divergences) expect(Object.hasOwn(texts.complianceDivergenceTopics, key)).toBe(true);
    }
  });

  it("Soma das contagens: as tentativas recusadas do exemplo", () => {
    expect(sumCounts(exampleInsights.attempts)).toBe(4);
    expect(sumCounts([])).toBe(0);
  });
});
