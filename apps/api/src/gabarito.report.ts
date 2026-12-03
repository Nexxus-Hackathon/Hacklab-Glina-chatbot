import { answerQuestion, engineGabarito, engineVariants, exampleDocumentTexts as sourceDocuments, explainQuestion } from "@app/contract";
import type { Answer, AnswerKind, Explanation, GabaritoRow } from "@app/contract";

/**
 * Relatório do gabarito: passa cada pergunta pelo motor e compara com a resposta esperada.
 * O teste `gabarito.test.ts` usa estas funções; `npm run gabarito -w @app/api` imprime a tabela.
 */

export interface RowResult {
  row: GabaritoRow;
  answer: Answer;
  /** O rastro da decisão do motor (motivo, termos, melhor item). */
  trace: Explanation;
  ok: boolean;
  /** O que divergiu do esperado; vazio quando `ok`. */
  motivo: string;
}

export interface Summary {
  total: number;
  correct: number;
  /** Linhas por tipo esperado (linha) e tipo obtido (coluna). */
  matrix: Record<AnswerKind, Record<AnswerKind, number>>;
  /** Abstenção esperada e obtida. */
  abstentions: { hit: number; total: number };
  /** Esperava abstenção e veio resposta ou recusa: o chat inventou. */
  falseAnswers: number;
  /** Esperava resposta ou recusa e veio abstenção. */
  wrongAbstentions: number;
  refusals: { hit: number; total: number };
  /** Linhas com trecho esperado cuja citação é igual ao trecho e ao texto do item no corpus. */
  literalQuotes: { hit: number; total: number };
  /** Abstenções que trouxeram citação (devem ser zero). */
  abstainedWithCitation: number;
}

export const KINDS: readonly AnswerKind[] = ["answered", "abstained", "refused"];

/** Data fixa: o motor não depende dela, e assim o relatório sai igual em qualquer dia. */
const NOW = new Date("2026-12-02T12:00:00.000Z");

/** O texto do item no corpus, ou undefined se o item não existe. */
export function corpusText(documentId: string, section: string): string | undefined {
  return sourceDocuments.find((d) => d.id === documentId)?.clauses.find((c) => c.section === section)?.text;
}

/** A citação é literal: igual ao trecho esperado e ao texto do item citado no corpus. */
function isLiteral(row: GabaritoRow, answer: Answer): boolean {
  const citation = answer.citations[0];
  if (row.expect.quote === undefined || !citation) return false;
  return citation.quote === row.expect.quote && citation.quote === corpusText(citation.documentId, citation.section);
}

/** As divergências entre a resposta e o esperado da linha. */
export function problems(row: GabaritoRow, answer: Answer): string[] {
  const { expect } = row;
  const citation = answer.citations[0];
  const found: string[] = [];
  if (answer.kind !== expect.kind) found.push(`tipo ${answer.kind}, esperado ${expect.kind}`);
  if (answer.kind === "abstained" && citation) found.push("abstenção com citação");

  const fields = ["documentId", "version", "section"] as const;
  for (const field of fields) {
    const wanted = expect[field];
    if (wanted !== undefined && citation?.[field] !== wanted) found.push(`${field} ${citation?.[field] ?? "-"}, esperado ${wanted}`);
  }
  if (expect.anyOf && !expect.anyOf.some((c) => c.documentId === citation?.documentId && c.section === citation?.section)) {
    found.push(`citação ${citation ? `${citation.documentId} ${citation.section}` : "-"} fora das aceitas`);
  }
  if (expect.quote !== undefined && !isLiteral(row, answer)) found.push("trecho diferente do esperado ou do corpus");
  if (expect.previous !== undefined) {
    const got = citation?.previous;
    const same =
      got !== undefined &&
      got.version === expect.previous.version &&
      got.text === expect.previous.text &&
      got.archivedOn === expect.previous.archivedOn;
    if (!same) found.push(`previous ${got ? JSON.stringify(got) : "-"}, esperado ${JSON.stringify(expect.previous)}`);
  }
  if (expect.text !== undefined && answer.text !== expect.text) found.push(`texto "${answer.text}"`);
  if (expect.textStartsWith !== undefined && !answer.text.startsWith(expect.textStartsWith)) {
    found.push(`texto não começa com "${expect.textStartsWith}"`);
  }
  return found;
}

export function runGabarito(rows: readonly GabaritoRow[]): RowResult[] {
  return rows.map((row) => {
    const answer = answerQuestion(row.question, { id: row.id, now: NOW });
    const found = problems(row, answer);
    return { row, answer, trace: explainQuestion(row.question), ok: found.length === 0, motivo: found.join("; ") };
  });
}

export function summarize(results: readonly RowResult[]): Summary {
  const matrix = Object.fromEntries(KINDS.map((e) => [e, Object.fromEntries(KINDS.map((g) => [g, 0]))])) as Summary["matrix"];
  const summary: Summary = {
    total: results.length,
    correct: 0,
    matrix,
    abstentions: { hit: 0, total: 0 },
    falseAnswers: 0,
    wrongAbstentions: 0,
    refusals: { hit: 0, total: 0 },
    literalQuotes: { hit: 0, total: 0 },
    abstainedWithCitation: 0,
  };
  for (const { row, answer, ok } of results) {
    const expected = row.expect.kind;
    const got = answer.kind;
    matrix[expected][got] += 1;
    if (ok) summary.correct += 1;
    if (expected === "abstained") {
      summary.abstentions.total += 1;
      if (got === "abstained") summary.abstentions.hit += 1;
      else summary.falseAnswers += 1;
    } else if (got === "abstained") summary.wrongAbstentions += 1;
    if (expected === "refused") {
      summary.refusals.total += 1;
      if (got === "refused") summary.refusals.hit += 1;
    }
    if (row.expect.quote !== undefined) {
      summary.literalQuotes.total += 1;
      if (isLiteral(row, answer)) summary.literalQuotes.hit += 1;
    }
    if (got === "abstained" && answer.citations[0]) summary.abstainedWithCitation += 1;
  }
  return summary;
}

const cell = (text: string): string => text.replace(/\|/g, "\\|");

function source(answer: Answer): string {
  const citation = answer.citations[0];
  return citation ? `${citation.documentId} ${citation.section}` : "sem citação";
}

function trace({ reason, best }: Explanation): string {
  return best ? `${reason} (${best.documentId} ${best.section}, cobertura ${best.coverage.toFixed(2)})` : reason;
}

function table(results: readonly RowResult[]): string[] {
  const lines = ["| id | pergunta | esperado | obtido | fonte | rastro | ok |", "|---|---|---|---|---|---|---|"];
  for (const { row, answer, trace: t, ok, motivo } of results) {
    const status = ok ? "ok" : `FALHA: ${motivo}`;
    lines.push(`| ${row.id} | ${cell(row.question)} | ${row.expect.kind} | ${answer.kind} | ${source(answer)} | ${trace(t)} | ${cell(status)} |`);
  }
  return lines;
}

const ratio = ({ hit, total }: { hit: number; total: number }): string => `${hit}/${total}`;

/** O relatório em markdown: tabela por linha, resumo, matriz e, se houver, as variantes. */
export function formatReport(results: readonly RowResult[], variants: readonly RowResult[] = []): string {
  const s = summarize(results);
  const lines = [
    "## Gabarito",
    "",
    ...table(results),
    "",
    "### Resumo",
    "",
    "| medida | valor |",
    "|---|---|",
    `| linhas corretas | ${s.correct}/${s.total} |`,
    `| abstenções corretas | ${ratio(s.abstentions)} |`,
    `| falsas respostas | ${s.falseAnswers} |`,
    `| abstenções indevidas | ${s.wrongAbstentions} |`,
    `| recusas | ${ratio(s.refusals)} |`,
    `| citações literais | ${ratio(s.literalQuotes)} |`,
    `| abstenções com citação | ${s.abstainedWithCitation} |`,
    "",
    "### Matriz (esperado × obtido)",
    "",
    `| esperado \\ obtido | ${KINDS.join(" | ")} |`,
    `|---|${KINDS.map(() => "---").join("|")}|`,
    ...KINDS.map((e) => `| ${e} | ${KINDS.map((g) => s.matrix[e][g]).join(" | ")} |`),
  ];
  if (variants.length > 0) {
    const hits = variants.filter((v) => v.ok).length;
    lines.push("", "### Variantes (não bloqueiam o CI)", "", ...table(variants), "", `Acertos: ${hits}/${variants.length}`);
    // As linhas H são as perguntas fora da amostra (held-out): o subtotal delas sai à parte.
    const heldOut = variants.filter((v) => v.row.id.startsWith("H"));
    if (heldOut.length > 0) lines.push(`Held-out: ${heldOut.filter((v) => v.ok).length}/${heldOut.length}`);
  }
  return lines.join("\n");
}

if (require.main === module) {
  const results = runGabarito(engineGabarito);
  console.log(formatReport(results, runGabarito(engineVariants)));
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}
