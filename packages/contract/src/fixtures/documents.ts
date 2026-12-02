import type { DocumentSummary, SourceDocument } from "../types";
import { corpus } from "./corpus";

/** Só os campos da pasta da mesa: o texto dos itens fica de fora de GET /documents. */
function toSummary(doc: SourceDocument): DocumentSummary {
  const summary: DocumentSummary = { id: doc.id, title: doc.title, version: doc.version, status: doc.status, validFrom: doc.validFrom };
  if (doc.validUntil !== undefined) summary.validUntil = doc.validUntil;
  return summary;
}

/**
 * DOCUMENTOS DE EXEMPLO: as 5 pastas da mesa, na ordem em que aparecem, tiradas dos documentos fictícios (corpus.ts).
 * O front mostra estes no modo mock; a API de verdade devolve os dela no mesmo formato.
 */
export const documents: DocumentSummary[] = corpus.map(toSummary);
