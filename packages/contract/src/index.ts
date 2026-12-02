export * from "./types";
export * from "./validate";
export { items as exampleItems } from "./fixtures/items";
export { documents as exampleDocuments, documentTexts as exampleDocumentTexts } from "./fixtures/documents";
export { corpus as sourceDocuments } from "./fixtures/corpus";
export { gabarito as exampleGabarito, engineGabarito, engineVariants } from "./fixtures/gabarito";
export type { GabaritoGroup, GabaritoRow } from "./fixtures/gabarito";
export { citationFor, exampleAnswer, exampleIntent, quoteIsLiteral } from "./engine";
export type { ExampleIntent } from "./engine";
export { gabaritoScore, scoreAnswer } from "./gabarito";
export type { GabaritoScore } from "./gabarito";
export { addBusinessDays, addDays, daysBetween, formatBr, parseApplicationDate, todayIn } from "./dates";
export {
  ABSTAIN_NOTE,
  ABSTAIN_TEXT,
  MIN_COVERAGE,
  MIN_MATCHED,
  REFUSE_NOTE,
  REFUSE_PREFIX,
  answerQuestion,
  explainQuestion,
} from "./engine/answer";
export type { ExplainReason, Explanation } from "./engine/answer";
export { detect, GUARD_TERMS } from "./engine/guards";
export type { Guards } from "./engine/guards";
export { GENERIC, STOPWORDS, SYNONYMS, normalize, stem, terms, tokenize } from "./engine/text";
export { newestFirst } from "./mock";
