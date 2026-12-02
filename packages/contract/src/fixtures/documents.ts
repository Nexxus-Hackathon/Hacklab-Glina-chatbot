import type { DocumentSummary } from "../types";

/**
 * DOCUMENTOS DE EXEMPLO: as 5 pastas da mesa, na ordem em que aparecem. São fictícios, como o cenário do desafio.
 * O front mostra estes no modo mock; a API de verdade devolve os dela no mesmo formato.
 */
export const documents: DocumentSummary[] = [
  { id: "regulamento-v1", title: "Regulamento", version: "v1", status: "archived", validFrom: "2025-07-01", validUntil: "2026-02-28" },
  { id: "regulamento-v2", title: "Regulamento", version: "v2", status: "current", validFrom: "2026-03-01" },
  { id: "faq-v1", title: "FAQ", version: "v1", status: "current", validFrom: "2026-01-02" },
  { id: "taxas-v1", title: "Taxas", version: "v1", status: "current", validFrom: "2026-01-02" },
  { id: "kyc-v1", title: "KYC", version: "v1", status: "current", validFrom: "2026-01-02" },
];
