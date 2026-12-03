import {
  answerQuestion,
  engineGabarito,
  engineVariants,
  exampleDocumentTexts as sourceDocuments,
  exampleGabarito,
  explainQuestion,
  formatRate,
  kitGabarito,
  newBaseHeldOut,
  polarityVariants,
  rowToGabaritoCase,
  scoreCase,
  summarizeSet,
} from "@app/contract";
import type { Answer, AnswerKind, CaseScore, Explanation, GabaritoCase, GabaritoRow, SetSummary } from "@app/contract";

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

export interface SetReport {
  name: string;
  label: string;
  summary: SetSummary;
  scores: CaseScore[];
}

export const KINDS: readonly AnswerKind[] = ["answered", "abstained", "refused"];

/**
 * "Hoje" fixo: o relatório sai igual em qualquer dia. A pergunta com data de referência vai com `referenceDate`, como
 * no POST /ask: vale a base daquela data, e "hoje" continua sendo este dia.
 */
export const NOW = new Date("2026-12-02T12:00:00.000Z");

/** A resposta do motor de regras para uma pergunta, na data de referência dela. */
function ask(id: string, question: string, referenceDate: string | undefined, now: Date): Answer {
  return answerQuestion(question, referenceDate === undefined ? { id, now } : { id, now, referenceDate });
}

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
  const cited = new Set(answer.citations.map((c) => `${c.documentId}#${c.section}`));
  for (const ref of expect.alsoCites ?? []) if (!cited.has(ref)) found.push(`faltou citar ${ref}`);
  if (expect.basis !== undefined) {
    const got = answer.basis ? `${answer.basis.documentId}#${answer.basis.section}` : "-";
    const wanted = `${expect.basis.documentId}#${expect.basis.section}`;
    if (got !== wanted) found.push(`basis ${got}, esperado ${wanted}`);
    else if (answer.basis?.quote !== corpusText(expect.basis.documentId, expect.basis.section)) found.push("basis com trecho diferente do corpus");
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
  if (expect.mustMention !== undefined || expect.mustNotMention !== undefined) {
    const scored = scoreCase(rowToGabaritoCase(row), answer);
    for (const term of scored.missingMentions) found.push(`faltou mencionar "${term}"`);
    for (const term of scored.forbiddenMentions) found.push(`mencionou trecho proibido "${term}"`);
  }
  return found;
}

export function runGabarito(rows: readonly GabaritoRow[]): RowResult[] {
  return rows.map((row) => {
    const answer = ask(row.id, row.question, row.referenceDate, NOW);
    const found = problems(row, answer);
    const trace = explainQuestion(row.question, NOW, row.referenceDate === undefined ? {} : { referenceDate: row.referenceDate });
    return { row, answer, trace, ok: found.length === 0, motivo: found.join("; ") };
  });
}

/** Avalia um conjunto de `GabaritoCase` com `scoreCase` e devolve taxas + intervalo de Wilson a 95%. */
export function runCaseSet(name: string, label: string, cases: readonly GabaritoCase[], now: Date = NOW): SetReport {
  const scores = cases.map((gcase) => scoreCase(gcase, ask(gcase.id, gcase.question, gcase.referenceDate, now)));
  return { name, label, summary: summarizeSet(scores), scores };
}

/**
 * Roda todos os conjuntos de avaliação: placar, relatório do motor, kit do desafio, variantes, polaridade e os dois
 * fora da amostra (o escrito com a base anterior e o escrito com a atual).
 */
export function runAllSets(now: Date = NOW): SetReport[] {
  return [
    runCaseSet("placar", "Placar (32)", exampleGabarito, now),
    runCaseSet("relatorio", "Relatório do motor (20; tipo, item e menções)", engineGabarito.map(rowToGabaritoCase), now),
    runCaseSet("kit", "Kit do desafio (Q01-Q12; tipo, item ou basis e menções)", kitGabarito.map(rowToGabaritoCase), now),
    runCaseSet(
      "variantes",
      "Variantes (V1-V8)",
      engineVariants.filter((r) => r.id.startsWith("V")).map(rowToGabaritoCase),
      now,
    ),
    runCaseSet("polaridade", "Polaridade (P01-P07)", polarityVariants.map(rowToGabaritoCase), now),
    runCaseSet(
      "heldout",
      "Fora da amostra (H01-H25)",
      engineVariants.filter((r) => r.id.startsWith("H")).map(rowToGabaritoCase),
      now,
    ),
    runCaseSet("heldout-base", "Fora da amostra, base atual (H26-H40)", newBaseHeldOut.map(rowToGabaritoCase), now),
  ];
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

/** Tabela Markdown com as taxas e intervalos de Wilson a 95% de cada conjunto. */
export function formatSetsTable(sets: readonly SetReport[]): string[] {
  const lines = [
    "| conjunto | respondíveis | abstenção | recusa | citação | regra inventada |",
    "|---|---|---|---|---|---|",
  ];
  for (const set of sets) {
    const { answered, abstained, refused, citation, invented } = set.summary;
    lines.push(
      `| ${cell(set.label)} | ${formatRate(answered)} | ${formatRate(abstained)} | ${formatRate(refused)} | ${formatRate(citation)} | ${formatRate(invented)} |`,
    );
  }
  return lines;
}

function variantSection(title: string, rows: readonly RowResult[]): string[] {
  if (rows.length === 0) return [];
  const hits = rows.filter((v) => v.ok).length;
  return ["", `### ${title}`, "", ...table(rows), "", `Acertos: ${hits}/${rows.length}`];
}

/** O relatório em markdown: placar por conjunto, tabela detalhada do motor, matriz e variantes. */
export function formatReport(
  results: readonly RowResult[],
  variants: readonly RowResult[] = [],
  sets: readonly SetReport[] = runAllSets(),
): string {
  const s = summarize(results);
  const lines = [
    "## Placar por conjunto (IC 95% de Wilson)",
    "",
    "Cada linha confere tipo, item, citação literal (`quoteIsLiteral`) e menções (`scoreCase`); `version`, `quote`, `previous`, `text` e `textStartsWith` do relatório do motor continuam conferidos no teste por linha.",
    "",
    ...formatSetsTable(sets),
    "",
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
    const newBase = new Set(newBaseHeldOut.map((row) => row.id));
    const kit = variants.filter((v) => v.row.group === "kit");
    const originals = variants.filter((v) => v.row.id.startsWith("V"));
    const polarities = variants.filter((v) => v.row.id.startsWith("P"));
    const heldOut = variants.filter((v) => v.row.id.startsWith("H") && !newBase.has(v.row.id));
    const heldOutBase = variants.filter((v) => newBase.has(v.row.id));
    const others = variants.filter(
      (v) => v.row.group !== "kit" && !v.row.id.startsWith("V") && !v.row.id.startsWith("P") && !v.row.id.startsWith("H"),
    );
    lines.push(
      ...variantSection("Kit do desafio (Q01-Q12, bloqueiam o CI)", kit),
      ...variantSection("Variantes (V1-V8, não bloqueiam o CI)", originals),
      ...variantSection("Polaridade (P01-P07, não bloqueiam o CI)", polarities),
      ...variantSection("Fora da amostra (H01-H25, não bloqueiam o CI)", heldOut),
      ...variantSection("Fora da amostra, base atual (H26-H40, não bloqueiam o CI)", heldOutBase),
      ...variantSection("Outras variantes (não bloqueiam o CI)", others),
    );
  }
  return lines.join("\n");
}

/** As linhas que o relatório mostra além do relatório do motor: kit, variantes, polaridade e fora da amostra. */
export const REPORT_ROWS: readonly GabaritoRow[] = [...kitGabarito, ...engineVariants, ...polarityVariants, ...newBaseHeldOut];

if (require.main === module) {
  const sets = runAllSets();
  const results = runGabarito(engineGabarito);
  const variants = runGabarito(REPORT_ROWS);
  console.log(formatReport(results, variants, sets));
  // Bloqueiam: placar, relatório e kit com todas certas; regra inventada em qualquer conjunto.
  const blocking = new Set(["placar", "relatorio", "kit"]);
  const failed = sets.some(
    (s) => s.summary.invented.hit > 0 || (blocking.has(s.name) && s.summary.overall.hit !== s.summary.overall.total),
  );
  if (results.some((r) => !r.ok) || variants.some((r) => r.row.group === "kit" && !r.ok) || failed) process.exitCode = 1;
}
