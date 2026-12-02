import { quoteIsLiteral } from "./engine";
import { documentTexts } from "./fixtures/documents";
import type { Answer, AnswerKind, DocumentText, GabaritoCase, GabaritoResult } from "./types";

/**
 * Confere uma resposta contra o gabarito. Acerta quem traz o tipo esperado e os itens esperados, sem inventar regra.
 * Inventar regra é citar fonte onde devia dizer "não sei", ou citar um trecho que não está palavra por palavra no
 * documento: isso conta mesmo quando o tipo da resposta bate.
 */
export function scoreAnswer(gcase: GabaritoCase, answer: Answer, documents: DocumentText[] = documentTexts): GabaritoResult {
  const cited = new Set(answer.citations.map((c) => `${c.documentId}#${c.section}`));
  const literal = answer.citations.every((c) => quoteIsLiteral(c, documents));
  const invented = !literal || (gcase.expect.kind === "abstained" && answer.citations.length > 0);
  const citesExpected = (gcase.expect.citations ?? []).every((ref) => cited.has(ref));
  return { caseId: gcase.id, ok: answer.kind === gcase.expect.kind && citesExpected && !invented, invented, got: answer.kind };
}

export interface GabaritoScore {
  answered: { ok: number; total: number };
  abstained: { ok: number; total: number };
  refused: { ok: number; total: number };
  /** Quantas respostas inventaram regra. A meta é zero. */
  invented: number;
}

/** O placar: acertos por tipo esperado e regras inventadas. Perguntas ainda sem resultado contam no total, não nos acertos. */
export function gabaritoScore(cases: GabaritoCase[], results: GabaritoResult[]): GabaritoScore {
  const byId = new Map(results.map((r) => [r.caseId, r]));
  const tally = (kind: AnswerKind) => {
    const of = cases.filter((c) => c.expect.kind === kind);
    return { ok: of.filter((c) => byId.get(c.id)?.ok).length, total: of.length };
  };
  return { answered: tally("answered"), abstained: tally("abstained"), refused: tally("refused"), invented: results.filter((r) => r.invented).length };
}
