import type { Citation, Clause, SourceClause, SourceDocument } from "../types";
import type { RedemptionRule } from "./days";
import { textTerms } from "./text";

/**
 * A BASE NUMA DATA. Quais documentos valem na data, o índice BM25 dos itens deles e as citações, sempre a partir da
 * lista de documentos recebida (a base oficial ou outra, nos testes). Nada aqui lança erro por item que falta: quem
 * procura recebe `undefined` e decide.
 */

/** Um item de um documento. */
export interface Located {
  doc: SourceDocument;
  clause: SourceClause;
}

/** "regulamento-v2#7.2" */
export const refOf = ({ doc, clause }: Located): string => `${doc.id}#${clause.section}`;

/** A data está dentro da vigência escrita no documento. `validUntil` é o último dia em que ele vale. */
function covers(doc: SourceDocument, date: string): boolean {
  return doc.validFrom <= date && (doc.validUntil === undefined || date <= doc.validUntil);
}

/**
 * O documento vale na data: a vigência cobre a data e nenhuma versão que o substitui (`replaces`) também vale nela.
 * Assim a troca de versão funciona com `validUntil` no último dia da versão antiga e também no primeiro dia da nova:
 * no dia em que as duas cobrem a data, vale a nova.
 */
export function inForce(doc: SourceDocument, date: string, corpus: readonly SourceDocument[]): boolean {
  return covers(doc, date) && !corpus.some((other) => other.replaces === doc.id && covers(other, date));
}

/** Os documentos que valem na data, na ordem da base. */
export function documentsInForce(corpus: readonly SourceDocument[], date: string): SourceDocument[] {
  return corpus.filter((doc) => inForce(doc, date, corpus));
}

export function findDocument(corpus: readonly SourceDocument[], id: string): SourceDocument | undefined {
  return corpus.find((doc) => doc.id === id);
}

export function locate(corpus: readonly SourceDocument[], documentId: string, section: string): Located | undefined {
  const doc = findDocument(corpus, documentId);
  const clause = doc?.clauses.find((c) => c.section === section);
  return doc && clause ? { doc, clause } : undefined;
}

/** "regulamento-v2#7.2" → o item. */
export function locateRef(corpus: readonly SourceDocument[], ref: string): Located | undefined {
  const [documentId = "", section = ""] = ref.split("#");
  return locate(corpus, documentId, section);
}

/** A versão que o documento substitui, se ela estiver na base. */
export function replacedOf(corpus: readonly SourceDocument[], doc: SourceDocument): SourceDocument | undefined {
  return doc.replaces === undefined ? undefined : findDocument(corpus, doc.replaces);
}

/** A versão que vale na data e descende do documento (substitui ele, direta ou indiretamente). */
export function successorInForce(corpus: readonly SourceDocument[], doc: SourceDocument, date: string): SourceDocument | undefined {
  let current: SourceDocument | undefined = doc;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const id: string = current.id;
    const next = corpus.find((other) => other.replaces === id);
    if (next && inForce(next, date, corpus)) return next;
    current = next;
  }
  return undefined;
}

// --- Índice BM25 dos itens vigentes numa data -------------------------------------------------------------------

const K1 = 1.2;
const B = 0.75;
/** Desempate depois do BM25: regulamento > taxas > KYC > FAQ. */
const PRIORITY: Record<string, number> = { Regulamento: 3, Taxas: 2, KYC: 1, FAQ: 0 };

export interface Entry extends Located {
  /** Posição entre os itens vigentes: último desempate. */
  order: number;
  tf: Map<string, number>;
  length: number;
  priority: number;
}

export interface Hit {
  entry: Entry;
  matched: number;
  score: number;
}

export interface Index {
  corpus: readonly SourceDocument[];
  date: string;
  /** Os documentos que valem na data. */
  docs: SourceDocument[];
  entries: Entry[];
  /** Ids de todos os itens dos documentos vigentes, na ordem da base: o que a IA pode escolher. */
  ids: string[];
  documentFrequency: Map<string, number>;
  averageLength: number;
}

/**
 * Entra no índice todo item dos documentos vigentes, menos a pergunta da FAQ que aponta para um item que não vale na
 * data (ou não existe): a citação da FAQ é sempre o item oficial, e ele precisa valer.
 */
function buildIndex(corpus: readonly SourceDocument[], date: string): Index {
  const docs = documentsInForce(corpus, date);
  const validRef = (clause: SourceClause): boolean => {
    if (!clause.ref) return true;
    const target = locate(corpus, clause.ref.documentId, clause.ref.section);
    return target !== undefined && docs.includes(target.doc);
  };
  const entries: Entry[] = docs
    .flatMap((doc) => doc.clauses.filter(validRef).map((clause) => ({ doc, clause })))
    .map(({ doc, clause }, order) => {
      const all = textTerms([clause.text, ...(clause.keywords ?? [])].join(" "));
      const tf = new Map<string, number>();
      for (const term of all) tf.set(term, (tf.get(term) ?? 0) + 1);
      return { doc, clause, order, tf, length: all.length, priority: PRIORITY[doc.title] ?? 0 };
    });
  const documentFrequency = new Map<string, number>();
  for (const entry of entries) for (const term of entry.tf.keys()) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
  const averageLength = entries.length === 0 ? 0 : entries.reduce((sum, entry) => sum + entry.length, 0) / entries.length;
  const ids = docs.flatMap((doc) => doc.clauses.map((clause) => `${doc.id}#${clause.section}`));
  return { corpus, date, docs, entries, ids, documentFrequency, averageLength };
}

/** Um índice por base e por data, construído na primeira pergunta que precisa dele: a base não muda depois de usada. */
const indexes = new WeakMap<readonly SourceDocument[], Map<string, Index>>();

export function indexFor(corpus: readonly SourceDocument[], date: string): Index {
  let byDate = indexes.get(corpus);
  if (!byDate) {
    byDate = new Map();
    indexes.set(corpus, byDate);
  }
  let index = byDate.get(date);
  if (!index) {
    index = buildIndex(corpus, date);
    byDate.set(date, index);
  }
  return index;
}

function idf(index: Index, term: string): number {
  const df = index.documentFrequency.get(term) ?? 0;
  return Math.log(1 + (index.entries.length - df + 0.5) / (df + 0.5));
}

/** Itens com pelo menos um termo casado, do melhor para o pior: casados ↓, BM25 ↓, prioridade ↓, ordem ↑. */
export function rank(index: Index, queryTerms: string[], accept: (entry: Entry) => boolean = () => true): Hit[] {
  const hits: Hit[] = [];
  for (const entry of index.entries) {
    if (!accept(entry)) continue;
    let matched = 0;
    let score = 0;
    for (const term of queryTerms) {
      const tf = entry.tf.get(term);
      if (tf === undefined) continue;
      matched += 1;
      score += (idf(index, term) * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * entry.length) / index.averageLength));
    }
    if (matched > 0) hits.push({ entry, matched, score });
  }
  return hits.sort(
    (a, b) => b.matched - a.matched || b.score - a.score || b.entry.priority - a.entry.priority || a.entry.order - b.entry.order,
  );
}

/** Um item de um documento vigente na data do índice. */
export function locateInForce(index: Index, ref: string): Located | undefined {
  const found = locateRef(index.corpus, ref);
  return found && index.docs.includes(found.doc) ? found : undefined;
}

/**
 * O item do prazo de resgate vigente na data do índice: o primeiro item com prazo mínimo (`minDays`, o 7.2), fora dos
 * itens divergentes. O prazo das contas sai daqui, nunca de número escrito no código.
 */
export function redemptionItem(index: Index): Located | undefined {
  return index.entries.find((entry) => entry.clause.minDays !== undefined && entry.clause.divergent === undefined);
}

/** O prazo do item e a vigência da versão dele, para a conta pela data da aplicação. */
export function ruleOf({ doc, clause }: Located): RedemptionRule | undefined {
  if (clause.minDays === undefined) return undefined;
  const rule: RedemptionRule = { days: clause.minDays, version: doc.version, validFrom: doc.validFrom };
  if (doc.validUntil !== undefined) rule.validUntil = doc.validUntil;
  return rule;
}

/** O regulamento vigente na data do índice e um item dele. */
export function regulationItem(index: Index, section: string): Located | undefined {
  const regulation = index.docs.find((doc) => doc.title === "Regulamento");
  const clause = regulation?.clauses.find((c) => c.section === section);
  return regulation && clause ? { doc: regulation, clause } : undefined;
}

// --- Citações ---------------------------------------------------------------------------------------------------

/** "2026-10-01" → "01/10/2026", sem passar por Date (fuso não muda o dia). */
export function formatDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

const asClause = ({ section, text }: SourceClause): Clause => ({ section, text });

/** A citação de um item: o texto exato, os vizinhos e, se o item mudou de versão, o que dizia antes. */
export function citationOf(corpus: readonly SourceDocument[], { doc, clause }: Located): Citation {
  const citation: Citation = {
    documentId: doc.id,
    documentTitle: doc.documentTitle,
    version: doc.version,
    validFrom: doc.validFrom,
    section: clause.section,
    quote: clause.text,
  };
  const position = doc.clauses.indexOf(clause);
  const before = doc.clauses[position - 1];
  const after = doc.clauses[position + 1];
  if (before) citation.before = asClause(before);
  if (after) citation.after = asClause(after);
  const old = replacedOf(corpus, doc);
  if (clause.change && old?.validUntil !== undefined) {
    citation.previous = { version: old.version, text: clause.change.previous, archivedOn: old.validUntil };
  }
  return citation;
}

/**
 * O item principal primeiro, depois os `seeAlso` dele, sem repetir. Fica fora o complemento divergente, o que não
 * existe e o que não vale na data (versão futura ou já substituída).
 */
export function citationsOf(corpus: readonly SourceDocument[], main: Located, date: string): Citation[] {
  const extras = (main.clause.seeAlso ?? [])
    .map((ref) => locateRef(corpus, ref))
    .filter((item): item is Located => item !== undefined && item.clause.divergent === undefined && inForce(item.doc, date, corpus));
  const seen = new Set<string>();
  return [main, ...extras]
    .filter((item) => {
      const key = refOf(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((item) => citationOf(corpus, item));
}
