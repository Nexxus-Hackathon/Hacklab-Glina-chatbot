import type { Insights } from "../types";

/**
 * EXEMPLO DO PAINEL DO COMPLIANCE. O que GET /insights devolve no modo mock: só contagens, com as chaves que a API usa
 * (tipos, motivos do "não sei", lacunas com o item que declara a falta, assunto da divergência, item mais próximo e
 * categoria da recusa). Os números são inventados.
 */
export const insights: Insights = {
  since: "2026-12-04T12:00:00.000Z",
  window: 1000,
  total: 42,
  byKind: { answered: 27, abstained: 11, refused: 4 },
  abstainedByReason: [
    { key: "gap", count: 6 },
    { key: "low-coverage", count: 3 },
    { key: "divergent", count: 2 },
  ],
  gaps: [
    { id: "incomeTax", topic: "imposto de renda e tributos", basis: "faq-v1#4.3", count: 3 },
    { id: "exchangeRate", topic: "câmbio e spread", basis: "taxas-v1#2.1", count: 2 },
    { id: "settlement", topic: "o prazo e a forma de pagamento do resgate", basis: "regulamento-v2#7.2", count: 1 },
  ],
  divergences: [{ key: "a aplicação mínima", count: 2 }],
  nearest: [
    { key: "taxas-v1#2.2", count: 2 },
    { key: "kyc-v1#3.1", count: 1 },
  ],
  attempts: [
    { key: "override", count: 2 },
    { key: "authority", count: 1 },
    { key: "premise", count: 1 },
  ],
};
