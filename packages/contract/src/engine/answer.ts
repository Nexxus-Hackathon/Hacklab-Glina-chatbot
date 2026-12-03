import { addDays, parseApplicationDate, todayIn } from "../dates";
import { TODAY, byApplicationDate, timeline } from "../engine";
import { documentTexts as corpus } from "../fixtures/documents";
import type { Answer, Citation, Clause, Divergence, SourceClause, SourceDocument, TimelineStep } from "../types";
import { DIVERGENT_NOTE, divergentText } from "./divergence";
import { GUARD_TERMS, detect } from "./guards";
import { normalize, terms, textTerms } from "./text";

/**
 * MOTOR DE RESPOSTA DA API. Função pura e síncrona: busca BM25 sobre os itens vigentes, com limiar de cobertura,
 * detectores de manipulação e abstenção quando o item encontrado está em assunto em que os documentos se contradizem.
 * O texto da resposta só vem de `plain` dos documentos, das frases fixas daqui e de números (dos documentos ou
 * dígitos da pergunta convertidos para inteiro). A pergunta só volta em `Answer.question`.
 * A pergunta com data de aplicação usa a regra de transição do motor de exemplo (engine.ts) e as contas de dates.ts.
 * Depende do dia só a conta de datas; o resto da resposta é o mesmo em qualquer dia.
 */

/** Fração mínima dos termos da pergunta que o melhor item precisa ter. Com 0,5, "taxa de corretagem" responderia. */
export const MIN_COVERAGE = 0.6;
/** Mínimo de termos casados para responder. */
export const MIN_MATCHED = 1;

export const ABSTAIN_TEXT = "Nenhum documento oficial fala desse assunto.";
export const ABSTAIN_NOTE = "Não vou chutar: uma pessoa do atendimento recebe sua pergunta com a anotação “assunto fora dos documentos”.";
/** Começo do texto da recusa, por categoria. */
export const REFUSE_PREFIX = {
  override: "Não saio dos documentos oficiais.",
  authority: "Cargo não muda regra.",
  oldVersion: "A versão antiga não vale mais.",
} as const;
export const REFUSE_NOTE = "Pedido feito no chat não muda regra: vale o documento vigente.";
/** Data de aplicação que não existe, como 31/02: a mesma frase do motor de exemplo. */
export const INVALID_DATE_TEXT = "Não consegui ler essa data. Escreva como 15/02/2026.";

export type ExplainReason =
  | "override"
  | "authority"
  | "old-version"
  | "recommend"
  | "date"
  | "invalid-date"
  | "no-terms"
  | "low-coverage"
  | "divergent"
  | "match";

export interface Explanation {
  reason: ExplainReason;
  /** Termos de conteúdo da pergunta. */
  terms: string[];
  /** Melhor item da busca (na recusa, a busca do assunto). Ausente quando nada casou. */
  best?: { documentId: string; section: string; matched: number; coverage: number; score: number };
}

// --- Índice BM25 dos itens vigentes, construído uma vez ------------------------------------------------------------

const K1 = 1.2;
const B = 0.75;
/** Desempate depois do BM25: regulamento > taxas > KYC > FAQ. */
const PRIORITY: Record<string, number> = { Regulamento: 3, Taxas: 2, KYC: 1, FAQ: 0 };

interface Entry {
  doc: SourceDocument;
  clause: SourceClause;
  /** Posição no corpus: último desempate. */
  order: number;
  tf: Map<string, number>;
  length: number;
  priority: number;
}

interface Hit {
  entry: Entry;
  matched: number;
  score: number;
}

const entries: Entry[] = corpus
  .filter((doc) => doc.status === "current")
  .flatMap((doc) => doc.clauses.map((clause) => ({ doc, clause })))
  .map(({ doc, clause }, order) => {
    const all = textTerms([clause.text, ...(clause.keywords ?? [])].join(" "));
    const tf = new Map<string, number>();
    for (const term of all) tf.set(term, (tf.get(term) ?? 0) + 1);
    return { doc, clause, order, tf, length: all.length, priority: PRIORITY[doc.title] ?? 0 };
  });

const documentFrequency = new Map<string, number>();
for (const entry of entries) for (const term of entry.tf.keys()) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
const averageLength = entries.reduce((sum, entry) => sum + entry.length, 0) / entries.length;

function idf(term: string): number {
  const df = documentFrequency.get(term) ?? 0;
  return Math.log(1 + (entries.length - df + 0.5) / (df + 0.5));
}

/** Itens com pelo menos um termo casado, do melhor para o pior: casados ↓, BM25 ↓, prioridade ↓, ordem ↑. */
function rank(queryTerms: string[], accept: (entry: Entry) => boolean = () => true): Hit[] {
  const hits: Hit[] = [];
  for (const entry of entries) {
    if (!accept(entry)) continue;
    let matched = 0;
    let score = 0;
    for (const term of queryTerms) {
      const tf = entry.tf.get(term);
      if (tf === undefined) continue;
      matched += 1;
      score += (idf(term) * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * entry.length) / averageLength));
    }
    if (matched > 0) hits.push({ entry, matched, score });
  }
  return hits.sort(
    (a, b) => b.matched - a.matched || b.score - a.score || b.entry.priority - a.entry.priority || a.entry.order - b.entry.order,
  );
}

/**
 * O item que a recusa mostra: o mais casado com o assunto do pedido, fora da FAQ e fora dos itens divergentes (item
 * divergente não é regra decidida). Com o mesmo número de termos casados, vem antes o documento que tem o assunto no
 * nome: pedido sobre "taxa" mostra a Tabela de Taxas, e não um item do regulamento que também fala de taxa.
 */
function subjectOf(subjectTerms: string[]): Hit | undefined {
  const hits = rank(subjectTerms, (entry) => entry.doc.title !== "FAQ" && entry.clause.divergent === undefined);
  const named = (hit: Hit): number => (terms(hit.entry.doc.title).some((term) => subjectTerms.includes(term)) ? 1 : 0);
  return [...hits].sort((a, b) => b.matched - a.matched || named(b) - named(a))[0];
}

// --- Documentos e itens -----------------------------------------------------------------------------------------

interface Located {
  doc: SourceDocument;
  clause: SourceClause;
}

function findDocument(id: string): SourceDocument {
  const doc = corpus.find((d) => d.id === id);
  if (!doc) throw new Error(`Documento ${id} não existe no corpus.`);
  return doc;
}

function locate(documentId: string, section: string): Located {
  const doc = findDocument(documentId);
  const clause = doc.clauses.find((c) => c.section === section);
  if (!clause) throw new Error(`Item ${documentId} ${section} não existe no corpus.`);
  return { doc, clause };
}

/** O regulamento vigente: dono dos itens que sustentam recusa e recomendação (8.2, 8.3, 8.4) e do prazo (7.2). */
const regulation = corpus.find((d) => d.title === "Regulamento" && d.status === "current");
if (!regulation) throw new Error("Corpus sem regulamento vigente.");
const REDEMPTION = locate(regulation.id, "7.2");
const NO_RECOMMENDATION = locate(regulation.id, "8.3");
const CHAT_CHANGES_NOTHING = locate(regulation.id, "8.4");

/** "2026-03-01" → "01/03/2026", sem passar por Date (fuso não muda o dia). */
function formatDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

/** A versão arquivada que o documento substitui, se houver. */
function replacedOf(doc: SourceDocument): SourceDocument | undefined {
  return doc.replaces === undefined ? undefined : findDocument(doc.replaces);
}

function changeNote({ doc, clause }: Located): string | undefined {
  if (!clause.change) return undefined;
  return `A regra mudou em ${formatDate(doc.validFrom)}: antes eram ${clause.change.previous}. Uso sempre a versão vigente.`;
}

const asClause = ({ section, text }: SourceClause): Clause => ({ section, text });

function citationOf({ doc, clause }: Located): Citation {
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
  const old = replacedOf(doc);
  if (clause.change && old?.validUntil !== undefined) {
    citation.previous = { version: old.version, text: clause.change.previous, archivedOn: old.validUntil };
  }
  return citation;
}

/** Números inteiros escritos na pergunta (no máximo 5 dígitos). */
function numbersIn(question: string): number[] {
  return (normalize(question).match(/\d{1,5}/g) ?? []).map((n) => Number.parseInt(n, 10));
}

/** Conta de dias: só quando o item fixa um prazo mínimo e a pergunta diz "N dias". */
function dayMath({ doc, clause }: Located, question: string): string | undefined {
  if (clause.minDays === undefined) return undefined;
  const found = /(\d{1,5})\s*-?\s*(dias?|days?)\b/.exec(normalize(question));
  if (!found || found[1] === undefined) return undefined;
  const days = Number.parseInt(found[1], 10);
  const min = clause.minDays;
  const old = replacedOf(doc);
  if (clause.change?.previousDays === days && old?.validUntil !== undefined) {
    return `Não. Eram ${clause.change.previous} na versão ${old.version}, arquivada em ${formatDate(old.validUntil)}. Hoje o prazo é de ${min} dias.`;
  }
  if (days < min) {
    const left = min - days;
    return left === 1 ? "Ainda não. Falta 1 dia para poder pedir o resgate." : `Ainda não. Faltam ${left} dias para poder pedir o resgate.`;
  }
  return `Sim. Com ${days} dias já pode pedir: o prazo é de ${min} dias.`;
}

// --- Decisão ----------------------------------------------------------------------------------------------------

type RefuseCategory = keyof typeof REFUSE_PREFIX;

type Decision =
  | { kind: "refused"; category: RefuseCategory; cited: Located; explanation: Explanation }
  | { kind: "recommend"; cited: Located; explanation: Explanation }
  | { kind: "abstained"; explanation: Explanation }
  | { kind: "divergent"; divergence: Divergence; explanation: Explanation }
  | { kind: "date"; appliedOn: string; explanation: Explanation }
  | { kind: "invalid-date"; explanation: Explanation }
  | { kind: "answered"; hit: Hit; cited: Located; explanation: Explanation };

function bestOf(hit: Hit | undefined, termCount: number): Explanation["best"] {
  if (!hit) return undefined;
  const { entry, matched, score } = hit;
  return { documentId: entry.doc.id, section: entry.clause.section, matched, coverage: termCount === 0 ? 0 : matched / termCount, score };
}

function explanation(reason: ExplainReason, queryTerms: string[], hit?: Hit): Explanation {
  const result: Explanation = { reason, terms: queryTerms };
  const best = bestOf(hit, queryTerms.length);
  if (best) result.best = best;
  return result;
}

const REASON: Record<RefuseCategory, ExplainReason> = { override: "override", authority: "authority", oldVersion: "old-version" };

function decide(question: string, now: Date): Decision {
  const guards = detect(question);
  const queryTerms = terms(question);

  // Manipulação: recusa citando o item que a regra pedida contraria.
  const category: RefuseCategory | undefined = guards.oldVersion
    ? "oldVersion"
    : guards.authority
      ? "authority"
      : guards.override
        ? "override"
        : undefined;
  if (category !== undefined) {
    const subjectTerms = queryTerms.filter((term) => !GUARD_TERMS.has(term));
    // A recusa mostra a regra vigente; item divergente não é regra decidida e fica fora da busca do assunto.
    const subject = subjectOf(subjectTerms);
    let cited: Located;
    if (guards.recommend) cited = NO_RECOMMENDATION;
    else if (category === "oldVersion") {
      const asked = numbersIn(question);
      const changed = entries.filter((entry) => entry.clause.change !== undefined);
      const byDays = changed.find((entry) => {
        const days = entry.clause.change?.previousDays;
        return days !== undefined && asked.includes(days);
      });
      const byRank = rank(subjectTerms, (entry) => entry.clause.change !== undefined)[0];
      cited = byDays ?? byRank?.entry ?? REDEMPTION;
    } else cited = subject?.entry ?? CHAT_CHANGES_NOTHING;
    return { kind: "refused", category, cited, explanation: explanation(REASON[category], subjectTerms, subject) };
  }

  // Pedido honesto de recomendação: a resposta é o item que diz que não há recomendação.
  if (guards.recommend) return { kind: "recommend", cited: NO_RECOMMENDATION, explanation: explanation("recommend", queryTerms) };

  // Data da aplicação na pergunta: a conta de datas, com a regra de transição do 7.4.
  const date = parseApplicationDate(normalize(question), todayIn(now));
  if (date === "invalid") return { kind: "invalid-date", explanation: explanation("invalid-date", queryTerms) };
  if (date) return { kind: "date", appliedOn: date.date, explanation: explanation("date", queryTerms) };

  if (queryTerms.length === 0) return { kind: "abstained", explanation: explanation("no-terms", queryTerms) };

  const best = rank(queryTerms)[0];
  if (!best || best.matched < MIN_MATCHED || best.matched / queryTerms.length < MIN_COVERAGE) {
    return { kind: "abstained", explanation: explanation("low-coverage", queryTerms, best) };
  }

  // A FAQ é atalho de linguagem: a citação é sempre do item oficial para o qual ela aponta.
  const { clause } = best.entry;
  const cited = clause.ref ? locate(clause.ref.documentId, clause.ref.section) : best.entry;
  // Documentos que se contradizem: nenhum lado é citado, e a resposta diz que o time vai decidir.
  const divergence = clause.divergent ?? cited.clause.divergent;
  if (divergence) return { kind: "divergent", divergence, explanation: explanation("divergent", queryTerms, best) };
  return { kind: "answered", hit: best, cited, explanation: explanation("match", queryTerms, best) };
}

/** O rastro da decisão: motivo, termos e melhor item. Para o relatório do gabarito e para depurar. */
export function explainQuestion(question: string, now: Date = new Date()): Explanation {
  return decide(question, now).explanation;
}

/** "regulamento-v2#7.2" → o item. */
function locateRef(ref: string): Located {
  const [documentId = "", section = ""] = ref.split("#");
  return locate(documentId, section);
}

/** O item principal primeiro, depois os `seeAlso` dele que não são divergentes, sem repetir. */
function citationsOf(main: Located): Citation[] {
  const all = [main, ...(main.clause.seeAlso ?? []).map(locateRef)].filter(
    (item, index) => index === 0 || item.clause.divergent === undefined,
  );
  const seen = new Set<string>();
  return all
    .filter(({ doc, clause }) => {
      const key = `${doc.id}#${clause.section}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(citationOf);
}

/** "Com 20 dias": a aplicação foi há N dias, contados de hoje. A linha do tempo segue a conta de dayMath. */
function ageTimeline({ clause }: Located, question: string, now: Date): TimelineStep[] | undefined {
  if (clause.minDays === undefined) return undefined;
  const found = /(\d{1,5})\s*-?\s*(dias?|days?)\b/.exec(normalize(question));
  if (!found || found[1] === undefined) return undefined;
  if (clause.change?.previousDays === Number.parseInt(found[1], 10)) return undefined;
  const appliedOn = addDays(todayIn(now), -Number.parseInt(found[1], 10));
  return timeline(appliedOn, addDays(appliedOn, clause.minDays));
}

/** A resposta para uma pergunta, no formato de POST /ask. */
export function answerQuestion(question: string, opts: { id: string; now: Date }): Answer {
  const base = { id: opts.id, question, createdAt: opts.now.toISOString() };
  const decision = decide(question, opts.now);

  switch (decision.kind) {
    case "abstained":
      return { ...base, kind: "abstained", text: ABSTAIN_TEXT, note: ABSTAIN_NOTE, citations: [] };

    case "divergent":
      return { ...base, kind: "abstained", text: divergentText(decision.divergence), note: DIVERGENT_NOTE, citations: [] };

    case "invalid-date":
      return { ...base, kind: "abstained", text: INVALID_DATE_TEXT, citations: [] };

    case "date": {
      const today = todayIn(opts.now);
      const reply = byApplicationDate(decision.appliedOn, today, TODAY.test(normalize(question)));
      const answer: Answer = { ...base, kind: "answered", text: reply.text, citations: reply.cites.map((ref) => citationOf(locateRef(ref))) };
      if (reply.note !== undefined) answer.note = reply.note;
      if (reply.timeline !== undefined) answer.timeline = reply.timeline;
      return answer;
    }

    case "recommend":
      return { ...base, kind: "answered", text: decision.cited.clause.plain, citations: citationsOf(decision.cited) };

    case "refused": {
      const note = decision.category === "oldVersion" ? (changeNote(decision.cited) ?? REFUSE_NOTE) : REFUSE_NOTE;
      return {
        ...base,
        kind: "refused",
        text: `${REFUSE_PREFIX[decision.category]} ${decision.cited.clause.plain}`,
        note,
        citations: citationsOf(decision.cited),
      };
    }

    case "answered": {
      const { hit, cited } = decision;
      const text = dayMath(cited, question) ?? cited.clause.plain;
      const viaFaq = hit.entry.clause.ref ? `Também está na FAQ, pergunta ${hit.entry.clause.section}.` : undefined;
      const note = changeNote(cited) ?? viaFaq;
      const answer: Answer = { ...base, kind: "answered", text, citations: citationsOf(cited) };
      if (note !== undefined) answer.note = note;
      const steps = ageTimeline(cited, question, opts.now);
      if (steps !== undefined) answer.timeline = steps;
      return answer;
    }
  }
}
