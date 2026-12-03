export * from "./types";
export * from "./validate";
export { items as exampleItems } from "./fixtures/items";
export { DIVERGENCES, documents as exampleDocuments, documentTexts as exampleDocumentTexts } from "./fixtures/documents";
export { gabarito as exampleGabarito, engineGabarito, engineVariants, polarityVariants, rowToGabaritoCase } from "./fixtures/gabarito";
export type { GabaritoGroup, GabaritoRow } from "./fixtures/gabarito";
export { citationFor, exampleAnswer, exampleIntent, quoteIsLiteral } from "./engine";
export type { ExampleIntent } from "./engine";
export { WILSON_Z_95, formatRate, gabaritoScore, quoteMatchesClause, rateMetric, scoreAnswer, scoreCase, summarizeSet, wilsonInterval } from "./gabarito";
export type { CaseScore, ConfidenceInterval, GabaritoScore, RateMetric, SetSummary } from "./gabarito";
export { addBusinessDays, addDays, daysBetween, formatBr, parseApplicationDate, todayIn } from "./dates";
export {
  ABSTAIN_NOTE,
  ABSTAIN_TEXT,
  INVALID_DATE_TEXT,
  MIN_COVERAGE,
  MIN_MATCHED,
  REFUSE_NOTE,
  REFUSE_PREFIX,
  answerQuestion,
  explainQuestion,
} from "./engine/answer";
export type { ExplainReason, Explanation } from "./engine/answer";
export { DIVERGENT_NOTE, divergentText } from "./engine/divergence";
export { detect, GUARD_TERMS } from "./engine/guards";
export type { Guards } from "./engine/guards";
export { GENERIC, STOPWORDS, SYNONYMS, normalize, stem, terms, tokenize } from "./engine/text";
export { newestFirst } from "./mock";
export { PROTOCOL_ALPHABET, PROTOCOL_LENGTH, PROTOCOL_PATTERN, isProtocol, protocolFrom } from "./protocol";
export * from "./ia";
