import type { Answer, AnswerMeta, Calculation, Citation, Lang } from "@app/contract";
import type { Texts } from "../i18n/pt";
import { formatDate, versionNumber } from "./format";

const LOCALE: Record<Lang, string> = { pt: "pt-BR", en: "en-US" };

/** A fonte de um trecho numa linha: documento, versão e item. É o que a pessoa copia para dizer de onde saiu a regra. */
export function sourceLine(t: Texts, citation: Pick<Citation, "documentTitle" | "version" | "section">): string {
  return t.sourceLine(citation.documentTitle, versionNumber(citation.version), citation.section);
}

/** A conta que o código fez, escrita: "(1980 - 10) / 10 = 197 cotas". O número sai no formato do idioma. */
export function calculationLine(calculation: Calculation, lang: Lang): string {
  const result = new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 6 }).format(calculation.result);
  return `${calculation.expression} = ${result} ${calculation.unit}`.trim();
}

/** Os primeiros caracteres da versão da base (um SHA-256): bastam para comparar duas respostas na tela. */
export function shortBase(baseVersion: string): string {
  return baseVersion.slice(0, 7);
}

/**
 * O rastro de uma resposta: a data usada para a vigência, a versão da base e quem respondeu (regras ou IA conferida).
 * Só entra o que a API mandou; sem `meta`, a lista vem vazia e a tela não mostra a linha.
 */
export function traceParts(t: Texts, meta: AnswerMeta | undefined, lang: Lang): string[] {
  if (!meta) return [];
  const date = meta.referenceDate ? formatDate(meta.referenceDate, lang) : "";
  return [
    date ? t.traceDate(date) : "",
    meta.baseVersion ? t.traceBase(shortBase(meta.baseVersion)) : "",
    meta.model ? `${t.traceOrigin[meta.origin]} (${meta.model})` : t.traceOrigin[meta.origin],
  ].filter(Boolean);
}

const quoted = (citation: Citation, t: Texts) => [`${t.sourceLabel}: ${sourceLine(t, citation)}`, `“${citation.quote}”`];

/**
 * A resposta em texto puro, para colar num e-mail ou no atendimento: a pergunta, a resposta, a conta, cada fonte com o
 * trecho literal e o rastro. No "não sei" vão o motivo, o que a base diz, os trechos que divergem e o protocolo.
 * Nada aqui é escrito pela tela além dos rótulos: os textos são os da API.
 */
export function answerAsText(t: Texts, answer: Answer, lang: Lang): string {
  const lines: string[] = [`${t.copyQuestion}: ${answer.question}`];
  lines.push(`${t.copyAnswer}: ${answer.kind === "abstained" ? `${t.copyAbstained} ` : ""}${answer.text}`);
  if (answer.note) lines.push(answer.note);
  if (answer.calculation) lines.push(`${t.calcLabel}: ${calculationLine(answer.calculation, lang)}`);
  for (const step of answer.timeline ?? []) lines.push(`${formatDate(step.date, lang)}: ${t.timelineStep(step.label)}`);
  if (answer.kind !== "abstained") for (const citation of answer.citations) lines.push(...quoted(citation, t));
  if (answer.basis) lines.push(`${t.copyBasis}: ${sourceLine(t, answer.basis)}`, `“${answer.basis.quote}”`);
  for (const side of answer.conflict?.sides ?? []) lines.push(`${t.copyConflict}: ${sourceLine(t, side)}`, `“${side.quote}”`);
  if (answer.handoff) lines.push(t.handoffProtocol(answer.handoff.protocol));
  const trace = traceParts(t, answer.meta, lang);
  if (trace.length) lines.push(trace.join(" · "));
  lines.push(t.disclaimer);
  return lines.join("\n");
}
