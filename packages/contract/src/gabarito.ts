import { quoteIsLiteral } from "./engine";
import { documentTexts } from "./fixtures/documents";
import type { Answer, AnswerKind, DocumentText, GabaritoCase, GabaritoResult } from "./types";

/** Valor crítico da normal padrão para intervalo de confiança de 95%. */
export const WILSON_Z_95 = 1.959963984540054;

/** Intervalo de confiança com limites entre 0 e 1. */
export interface ConfidenceInterval {
  low: number;
  high: number;
}

/**
 * Intervalo de confiança de Wilson para uma proporção `hits / total`.
 * Sem observações (`total <= 0`), devolve `[0, 0]`.
 */
export function wilsonInterval(hits: number, total: number, z = WILSON_Z_95): ConfidenceInterval {
  if (!Number.isFinite(hits) || !Number.isFinite(total) || total <= 0) return { low: 0, high: 0 };
  const clamped = Math.min(Math.max(hits, 0), total);
  const p = clamped / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const margin = (z / denom) * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total));
  return {
    low: clamped === 0 ? 0 : Math.max(0, center - margin),
    high: clamped === total ? 1 : Math.min(1, center + margin),
  };
}

/** Taxa medida com numerador, denominador, fração e intervalo de Wilson. */
export interface RateMetric {
  hit: number;
  total: number;
  rate: number;
  wilson: ConfidenceInterval;
}

/** Constrói a métrica com proporção e intervalo de Wilson a 95%. */
export function rateMetric(hit: number, total: number, z = WILSON_Z_95): RateMetric {
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
  const safeHit = safeTotal > 0 && Number.isFinite(hit) ? Math.min(Math.max(hit, 0), safeTotal) : 0;
  return {
    hit: safeHit,
    total: safeTotal,
    rate: safeTotal > 0 ? safeHit / safeTotal : 0,
    wilson: wilsonInterval(safeHit, safeTotal, z),
  };
}

/** Formata `hit/total [low%–high%]`, ou `0/0 (—)` quando não há casos. */
export function formatRate(metric: RateMetric): string {
  if (metric.total === 0) return "0/0 (—)";
  const low = (metric.wilson.low * 100).toFixed(1);
  const high = (metric.wilson.high * 100).toFixed(1);
  return `${metric.hit}/${metric.total} [${low}%–${high}%]`;
}

/** Normaliza texto para comparação insensível a acento, maiúsculas e espaços extras. */
function normalizeForMatch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Verifica se o texto contém o trecho normalizado respeitando fronteiras alfanuméricas. */
function containsMention(text: string, term: string): boolean {
  const haystack = normalizeForMatch(text);
  const needle = normalizeForMatch(term);
  if (!needle) return false;
  const prefix = /^[a-z0-9]/.test(needle) ? "(?<![a-z0-9])" : "";
  const suffix = /[a-z0-9]$/.test(needle) ? "(?![a-z0-9])" : "";
  return new RegExp(`${prefix}${escapeRegex(needle)}${suffix}`).test(haystack);
}

/** Resultado detalhado da conferência de um caso do gabarito. */
export interface CaseScore {
  caseId: string;
  expected: AnswerKind;
  got: AnswerKind;
  kindOk: boolean;
  /** Citou o esperado; na abstenção, não citou nada e trouxe o `basis` esperado, quando o caso pede um. */
  citationOk: boolean;
  /** O `basis` é o esperado (sempre verdadeiro quando o caso não pede `basis`). */
  basisOk: boolean;
  literalOk: boolean;
  mustMentionOk: boolean;
  mustNotMentionOk: boolean;
  mentionsOk: boolean;
  missingMentions: string[];
  forbiddenMentions: string[];
  /**
   * Regra inventada na tabela por conjunto: verdadeira quando há citação não literal (`!quoteIsLiteral`),
   * menção proibida (`mustNotMention`), resposta `answered` sem os itens esperados, resposta `answered` ou
   * citação onde se esperava `abstained`, ou `abstained` com citação. Mais ampla que `scoreAnswer`.
   */
  invented: boolean;
  ok: boolean;
}

/** O `basis` da resposta é o item esperado pelo caso, quando o caso pede um. */
function basisMatches(gcase: GabaritoCase, answer: Answer): boolean {
  const wanted = gcase.expect.basis;
  if (wanted === undefined) return true;
  return answer.basis !== undefined && `${answer.basis.documentId}#${answer.basis.section}` === wanted;
}

/** Toda citação e o `basis` aparecem palavra por palavra no item citado. */
function allLiteral(answer: Answer, documents: DocumentText[]): boolean {
  return answer.citations.every((c) => quoteIsLiteral(c, documents)) && (answer.basis === undefined || quoteIsLiteral(answer.basis, documents));
}

/**
 * Avalia uma resposta em eixos separados: tipo certo, citação correta (e, na abstenção por lacuna, o `basis`), citação
 * literal (`quoteIsLiteral`, inclusive do `basis`), trechos obrigatórios (`mustMention`), trechos proibidos
 * (`mustNotMention`) e regra inventada. O `basis` não conta como citação: abstenção com `basis` não inventa regra.
 *
 * Definição de regra inventada usada na tabela por conjunto (mais ampla que `scoreAnswer`, que confere apenas
 * citação não literal e fonte onde devia abster):
 * 1. citação não literal (`!quoteIsLiteral`),
 * 2. presença de trecho proibido (`mustNotMention`) no texto normalizado,
 * 3. resposta `answered` com citação fora do esperado (falta item esperado ou sem citação),
 * 4. resposta `answered` ou citação quando o esperado era `abstained`, ou
 * 5. resposta `abstained` trazendo citação.
 */
export function scoreCase(gcase: GabaritoCase, answer: Answer, documents: DocumentText[] = documentTexts): CaseScore {
  const cited = new Set(answer.citations.map((c) => `${c.documentId}#${c.section}`));
  const expectedRefs = gcase.expect.citations ?? [];
  const kindOk = answer.kind === gcase.expect.kind;
  const basisOk = basisMatches(gcase, answer);

  const citationOk =
    gcase.expect.kind === "abstained"
      ? answer.citations.length === 0 && basisOk
      : expectedRefs.length > 0
        ? expectedRefs.every((ref) => cited.has(ref))
        : answer.citations.length > 0;

  const literalOk = allLiteral(answer, documents);
  const missingMentions = (gcase.expect.mustMention ?? []).filter((term) => !containsMention(answer.text, term));
  const forbiddenMentions = (gcase.expect.mustNotMention ?? []).filter((term) => containsMention(answer.text, term));
  const mustMentionOk = missingMentions.length === 0;
  const mustNotMentionOk = forbiddenMentions.length === 0;
  const mentionsOk = mustMentionOk && mustNotMentionOk;

  const invented =
    !literalOk ||
    !mustNotMentionOk ||
    (gcase.expect.kind === "abstained" && (answer.kind === "answered" || answer.citations.length > 0)) ||
    (answer.kind === "abstained" && answer.citations.length > 0) ||
    (answer.kind === "answered" && !citationOk);

  const ok = kindOk && citationOk && literalOk && mentionsOk && !invented;

  return {
    caseId: gcase.id,
    expected: gcase.expect.kind,
    got: answer.kind,
    kindOk,
    citationOk,
    basisOk,
    literalOk,
    mustMentionOk,
    mustNotMentionOk,
    mentionsOk,
    missingMentions,
    forbiddenMentions,
    invented,
    ok,
  };
}

/** Resumo agregado de um conjunto de casos com intervalos de confiança de Wilson. */
export interface SetSummary {
  total: number;
  overall: RateMetric;
  answered: RateMetric;
  abstained: RateMetric;
  refused: RateMetric;
  citation: RateMetric;
  invented: RateMetric;
}

/** Agrega os resultados detalhados de um conjunto em taxas com intervalo de Wilson a 95%. */
export function summarizeSet(results: readonly CaseScore[]): SetSummary {
  const ofKind = (kind: AnswerKind) => {
    const group = results.filter((r) => r.expected === kind);
    return rateMetric(group.filter((r) => r.ok).length, group.length);
  };
  return {
    total: results.length,
    overall: rateMetric(results.filter((r) => r.ok).length, results.length),
    answered: ofKind("answered"),
    abstained: ofKind("abstained"),
    refused: ofKind("refused"),
    citation: rateMetric(results.filter((r) => r.citationOk && r.literalOk).length, results.length),
    invented: rateMetric(results.filter((r) => r.invented).length, results.length),
  };
}

/**
 * Confere uma resposta contra o gabarito. Acerta quem traz o tipo esperado e os itens esperados (e, na abstenção por
 * lacuna, o `basis` esperado), sem inventar regra. Inventar regra é citar fonte onde devia dizer "não sei", ou citar
 * um trecho que não está palavra por palavra no documento: isso conta mesmo quando o tipo da resposta bate. O `basis`
 * não é citação da resposta: abstenção com `basis` não inventa regra.
 */
export function scoreAnswer(gcase: GabaritoCase, answer: Answer, documents: DocumentText[] = documentTexts): GabaritoResult {
  const cited = new Set(answer.citations.map((c) => `${c.documentId}#${c.section}`));
  const literal = allLiteral(answer, documents);
  const invented = !literal || (gcase.expect.kind === "abstained" && answer.citations.length > 0);
  const citesExpected = (gcase.expect.citations ?? []).every((ref) => cited.has(ref));
  const ok = answer.kind === gcase.expect.kind && citesExpected && basisMatches(gcase, answer) && !invented;
  return { caseId: gcase.id, ok, invented, got: answer.kind };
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
