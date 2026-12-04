export * from "./types";
export * from "./validate";
export { spokenText } from "./speech";
export { items as exampleItems } from "./fixtures/items";
export { insights as exampleInsights } from "./fixtures/insights";
export { DIVERGENCES, FORWARDING, GAPS, KIT_ITEMS, documents as exampleDocuments, documentTexts as exampleDocumentTexts, readableDocument } from "./fixtures/documents";
export type { Gap, GapBasis } from "./fixtures/documents";
export { gabarito as exampleGabarito, engineGabarito, engineVariants, kitGabarito, newBaseHeldOut, polarityVariants, rowToGabaritoCase } from "./fixtures/gabarito";
export type { GabaritoGroup, GabaritoRow } from "./fixtures/gabarito";
export { citationFor, exampleAnswer, exampleIntent, quoteIsLiteral } from "./engine";
export type { ExampleIntent } from "./engine";
export { WILSON_Z_95, formatRate, gabaritoScore, rateMetric, scoreAnswer, scoreCase, summarizeSet, wilsonInterval } from "./gabarito";
export type { CaseScore, ConfidenceInterval, GabaritoScore, RateMetric, SetSummary } from "./gabarito";
export {
  addBusinessDays,
  addDays,
  daysBetween,
  formatBr,
  hasDateWithPreposition,
  hasVagueDate,
  mentionsApplication,
  parseApplicationDate,
  parseEventDate,
  parseQuestionDate,
  todayIn,
} from "./dates";
export type { DateRelation } from "./dates";
export { baseVersionOf, canonicalJson, sha256Hex } from "./base-version";
export {
  ABSTAIN_NOTE,
  ABSTAIN_TEXT,
  INVALID_DATE_TEXT,
  MAX_DAYS,
  MIN_COVERAGE,
  MIN_MATCHED,
  REFUSE_NOTE,
  REFUSE_PREFIX,
  QUOTA_NOTE,
  VAGUE_DATE_TEXT,
  answerQuestion,
  bm25Top,
  explainQuestion,
  futureApplicationNote,
  futureDateNote,
  internalsOf,
  prepare,
} from "./engine/answer";
export { REQUEST_NOTE } from "./engine/days";
export { GAP_NOTE, gapBasis, gapOf } from "./engine/gaps";
export type { AskOptions, ExplainReason, Explanation, Prepared } from "./engine/answer";
export { documentsInForce, inForce } from "./engine/corpus";
export { BM25_SIGNAL_TOP, checkOperands, finish, ruleUnderstanding, safeModelName } from "./engine/finish";
export type { Finished, Understanding } from "./engine/finish";
export { operandValue, parseNumberWords, parseNumeral, parseQuantity, spanInQuestion } from "./engine/operands";
export type { Quantity, QuantityUnit } from "./engine/operands";
export { parseQuotaQuestion, quotaCalculation, quotaReply } from "./engine/quota";
export type { QuotaQuestion } from "./engine/quota";
export { DIVERGENT_NOTE, divergentText } from "./engine/divergence";
export { detect, GUARD_TERMS } from "./engine/guards";
export type { Guards } from "./engine/guards";
export { GENERIC, STOPWORDS, SYNONYMS, normalize, stem, terms, tokenize } from "./engine/text";
export { newestFirst } from "./mock";
export { PROTOCOL_ALPHABET, PROTOCOL_LENGTH, PROTOCOL_PATTERN, isProtocol, protocolFrom } from "./protocol";
export * from "./ia";
export * from "./ia-incident";
