export * from "./types";
export * from "./validate";
export { items as exampleItems } from "./fixtures/items";
export { documents as exampleDocuments } from "./fixtures/documents";
export { corpus as sourceDocuments } from "./fixtures/corpus";
export { gabarito, variantes } from "./fixtures/gabarito";
export type { GabaritoGroup, GabaritoRow } from "./fixtures/gabarito";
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
export { exampleAnswer, newestFirst } from "./mock";
