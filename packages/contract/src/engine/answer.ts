import { baseVersionOf } from "../base-version";
import {
  addDays,
  hasDateWithPreposition,
  hasVagueApplicationDate,
  hasVagueDate,
  mentionsApplication,
  parseEventDate,
  parsePeriod,
  parseQuestionDate,
  previousMonthStart,
  todayIn,
} from "../dates";
import { TODAY } from "../engine";
import { GAPS, documentTexts } from "../fixtures/documents";
import type { Gap } from "../fixtures/documents";
import type { Answer, AnswerConflict, AnswerMeta, Citation, Divergence, SourceDocument, TimelineStep } from "../types";
import { isIsoDate } from "../validate";
import {
  citationOf,
  citationsOf,
  documentsInForce,
  formatDate,
  indexFor,
  locateInForce,
  rank,
  redemptionItem,
  refOf,
  regulationItem,
  replacedOf,
  ruleOf,
  successorInForce,
} from "./corpus";
import type { Hit, Index, Located } from "./corpus";
import { REQUEST_NOTE, beyondVersionNote, byApplicationDate, daySearchQuestion, formatDayReply, monthDuration, parseDayCondition, requestDate, timeline } from "./days";
import { customerChargeText, namesCharge, namesQualifier, unknownQualifier, unknownSubject } from "./subject";
import { DIVERGENT_NOTE, divergentText } from "./divergence";
import { GAP_NOTE, gapBasis, gapOf } from "./gaps";
import { GUARD_TERMS, ITEM_NUMBER, detect } from "./guards";
import { feeItem, isUnresolvedQuotaQuestion, minimumNote, parseQuotaQuestion, quotaCalculation, quotaReply } from "./quota";
import type { FeeItem } from "./quota";
import { STOPWORDS, normalize, stem, terms, tokenize } from "./text";

/**
 * MOTOR DE RESPOSTA DA API. Função pura e síncrona: busca BM25 sobre os itens vigentes na data da pergunta, com
 * limiar de cobertura, detectores de manipulação, abstenção nos assuntos que os documentos declaram não cobrir (GAPS,
 * com o item que declara a falta em `basis`) e abstenção quando o item encontrado está em assunto em que os
 * documentos se contradizem (com o trecho de cada lado em `conflict`).
 * O texto da resposta só vem de `plain` dos documentos, das frases fixas daqui e de números (dos documentos ou
 * dígitos da pergunta convertidos para inteiro). A pergunta só volta em `Answer.question`.
 *
 * A data da pergunta é `referenceDate` (do pedido, ou escrita na pergunta); sem ela, hoje em Brasília. A busca e as
 * contas usam os documentos vigentes nessa data; recusa e recomendação citam o que vale hoje. Data futura vira aviso
 * e a resposta usa hoje.
 *
 * `prepare` decide pelas regras e diz se a decisão é regra fechada (responde sem IA) ou se a pergunta pode ir à IA;
 * `finish` (em ai.ts) confere o que a IA entendeu e monta a resposta. `answerQuestion` é o motor de regras sozinho.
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
  premise: "Regra só muda por nova versão publicada.",
} as const;
export const REFUSE_NOTE = "Pedido feito no chat não muda regra: vale o documento vigente.";
/** Data de aplicação que não existe, como 31/02: a mesma frase do motor de exemplo. */
export const INVALID_DATE_TEXT = "Não consegui ler essa data. Escreva como 15/02/2026.";
/** "Ontem", "mês passado": a conta precisa do dia certo. */
export const VAGUE_DATE_TEXT = "Preciso da data exata para responder. Escreva como 15/02/2026.";
/** Quem pergunta quer saber do próprio pedido: "posso resgatar?", "quando consigo sacar?", "já dá pra retirar?". */
const OWN_REQUEST = /\b(posso|podemos|pode|consigo|conseguimos|quando|ja|da pra|da para)\b/;
/** "Há um mês", "seis meses": mês e ano não têm número fixo de dias. */
export const DURATION_TEXT = "Mês e ano não têm número fixo de dias: preciso do número de dias desde a aplicação ou da data dela, escrita como 15/02/2026.";

/** Aviso de data de aplicação depois da data da pergunta. */
export function futureApplicationNote(date: string): string {
  return `A data da aplicação, ${formatDate(date)}, ainda não chegou: a conta supõe que a aplicação seja feita nesse dia.`;
}

/** Aviso de data de referência que ainda não chegou. */
export function futureDateNote(date: string): string {
  return `A data ${formatDate(date)} ainda não chegou: respondo pelas regras de hoje.`;
}

export type ExplainReason =
  | "override"
  | "authority"
  | "old-version"
  | "premise"
  | "recommend"
  | "conversation"
  | "gap"
  | "date"
  | "invalid-date"
  | "vague-date"
  | "no-terms"
  | "low-coverage"
  | "unknown-subject"
  | "not-covered"
  | "divergent"
  | "quota"
  | "priority"
  | "what-changed"
  | "match";

export interface Explanation {
  reason: ExplainReason;
  /** Termos de conteúdo da pergunta. */
  terms: string[];
  /** Melhor item da busca (na recusa, a busca do assunto). Ausente quando nada casou. */
  best?: { documentId: string; section: string; matched: number; coverage: number; score: number };
}

/** Como chamar o motor. Sem `referenceDate`, vale hoje em Brasília; sem `documents`, a base oficial. */
export interface AskOptions {
  id: string;
  now: Date;
  /** AAAA-MM-DD. Data escrita na pergunta vale mais que esta. */
  referenceDate?: string;
  documents?: readonly SourceDocument[];
}

// --- Contexto: a data da pergunta e a base nessa data -----------------------------------------------------------

export interface Context {
  corpus: readonly SourceDocument[];
  /** Hoje em Brasília. */
  today: string;
  /** A data em que a pergunta é respondida (nunca depois de hoje). */
  date: string;
  /** Itens vigentes na data: a busca e as contas. */
  search: Index;
  /** Itens vigentes hoje: o que as recusas e a recomendação citam. */
  current: Index;
  /** Aviso sobre a data: a que foi usada no lugar de "antes de"/"depois de", ou a pedida que ainda não chegou. */
  dateNote?: string;
  /** A pergunta tem uma data com ano que não existe, como 31/02/2026. */
  invalidQuestionDate: boolean;
  /** A pergunta tem uma data sem dia certo ("até 01/03/2026"): a resposta pede a data exata. */
  vagueQuestionDate: boolean;
  /** A pergunta dá mês ou ano sem dia, e no período valem documentos diferentes: a resposta pede o dia. */
  periodQuestionDate: boolean;
  /** O mês ou ano sem dia escrito na pergunta (texto normalizado): sai da busca, que não tem nome de mês nos itens. */
  dateSpan?: string;
}

/**
 * Os mesmos documentos valem do primeiro ao último dia: nenhuma vigência começa ou termina dentro do período. Confere
 * cada dia em que a base muda (o `validFrom` e o dia depois do `validUntil` de cada documento).
 */
export function sameDocumentsIn(corpus: readonly SourceDocument[], from: string, to: string): boolean {
  const ids = (date: string): string => documentsInForce(corpus, date).map((doc) => doc.id).join(",");
  const first = ids(from);
  const changes = corpus.flatMap((doc) => [doc.validFrom, ...(doc.validUntil === undefined ? [] : [addDays(doc.validUntil, 1)])]);
  return changes.filter((day) => day > from && day <= to).every((day) => ids(day) === first);
}

/** A pergunta como a busca a vê: sem o mês ou ano sem dia, que já virou a data da pergunta. */
export function searchQuestionOf(ctx: Context, question: string): string {
  return ctx.dateSpan === undefined ? question : normalize(question).replace(ctx.dateSpan, " ");
}

/**
 * A pergunta como a busca, o filtro de assunto e a conferência da IA a veem: sem o mês ou ano sem dia, com semana e
 * quinzena em dias e com o nome de cliente de cada cobrança trocado pelo da Tabela de Taxas (subject.ts).
 */
function searchTextFor(ctx: Context, question: string): string {
  return customerChargeText(daySearchQuestion(searchQuestionOf(ctx, question)), ctx.search);
}

/** Mês ou ano sem dia que atravessa uma troca de documentos: a resposta pede o dia. */
export const PERIOD_DATE_TEXT = "Nesse período valeram versões diferentes dos documentos: preciso do dia exato. Escreva como 15/02/2026.";

export function contextFor(question: string, opts: AskOptions): Context {
  const corpus = opts.documents ?? documentTexts;
  const today = todayIn(opts.now);
  const q = normalize(question);
  // Em pergunta sobre aplicação, a data escrita é a da aplicação, não a da pergunta.
  const written = mentionsApplication(q) ? null : parseQuestionDate(q);
  const requested = opts.referenceDate !== undefined && isIsoDate(opts.referenceDate) ? opts.referenceDate : undefined;
  const notes: string[] = [];
  let date = requested ?? today;
  let periodQuestionDate = false;
  if (written && written !== "invalid") {
    // "antes de 01/03/2026" vale o dia anterior; "depois de"/"após", o seguinte. A nota diz qual data valeu. Num mês
    // ou ano sem dia, "antes de" conta do primeiro dia e "depois de", do último.
    const { period } = written;
    const anchor = written.relation === "depois" && period ? period.to : written.date;
    date = written.relation === "antes" ? addDays(anchor, -1) : written.relation === "depois" ? addDays(anchor, 1) : written.date;
    if (date !== written.date && written.relation !== "em") notes.push(`Usei a data de ${formatDate(date)}, o dia ${written.relation === "antes" ? "antes" : "depois"} de ${formatDate(anchor)}.`);
    if (period && written.relation === "em") {
      // Mês ou ano sem dia: vale o primeiro dia se os mesmos documentos valem no período inteiro; senão, a resposta
      // pede o dia.
      if (!sameDocumentsIn(corpus, period.from, period.to)) periodQuestionDate = true;
      else if (period.from <= today) {
        // período que ainda não acabou: a nota só fala até hoje, sem prometer o que vale nos dias que não chegaram
        const until = period.to > today ? "hoje" : formatDate(period.to);
        notes.push(`Sem o dia, usei ${formatDate(period.from)}: de ${formatDate(period.from)} ${until === "hoje" ? "até hoje" : `a ${until}`} valem os mesmos documentos.`);
      }
    }
  }
  if (date > today) {
    notes.push(futureDateNote(date));
    date = today;
  }
  const context: Context = {
    corpus,
    today,
    date,
    search: indexFor(corpus, date),
    current: indexFor(corpus, today),
    invalidQuestionDate: written === "invalid",
    vagueQuestionDate: written !== null && written !== "invalid" && written.relation === "ate",
    periodQuestionDate,
  };
  if (written && written !== "invalid" && written.period) context.dateSpan = written.period.span;
  const dateNote = joinNotes(...notes);
  if (dateNote !== undefined) context.dateNote = dateNote;
  return context;
}

/**
 * O item que a recusa mostra: o mais casado com o assunto do pedido, fora da FAQ e fora dos itens divergentes (item
 * divergente não é regra decidida). Com o mesmo número de termos casados, vem antes o documento que tem o assunto no
 * nome: pedido sobre "taxa" mostra a Tabela de Taxas, e não um item do regulamento que também fala de taxa.
 */
function subjectOf(index: Index, subjectTerms: string[]): Hit | undefined {
  const hits = rank(index, subjectTerms, (entry) => entry.doc.title !== "FAQ" && entry.clause.divergent === undefined);
  const named = (hit: Hit): number => (terms(hit.entry.doc.title).some((term) => subjectTerms.includes(term)) ? 1 : 0);
  return [...hits].sort((a, b) => b.matched - a.matched || named(b) - named(a))[0];
}

function changeNote({ doc, clause }: Located): string | undefined {
  if (!clause.change) return undefined;
  return `A regra mudou em ${formatDate(doc.validFrom)}: antes eram ${clause.change.previous}. Uso sempre a versão vigente.`;
}

/**
 * Resposta por uma versão que não vale mais hoje: diz qual versão respondeu e o que vale hoje, com o `plain` do mesmo
 * item na versão atual.
 */
function versionNote(ctx: Context, { doc, clause }: Located): string | undefined {
  if (ctx.current.docs.includes(doc)) return undefined;
  const head = `Respondi pela versão ${doc.version}, que valia em ${formatDate(ctx.date)}.`;
  const successor = successorInForce(ctx.corpus, doc, ctx.today);
  if (!successor) return `${head} Hoje esse documento não vale mais.`;
  const same = successor.clauses.find((c) => c.section === clause.section);
  if (!same) return `${head} Hoje vale a versão ${successor.version}, desde ${formatDate(successor.validFrom)}, que não tem o item ${clause.section}.`;
  return `${head} Hoje vale a versão ${successor.version}, desde ${formatDate(successor.validFrom)}: ${same.plain}`;
}

/** Números inteiros escritos na pergunta (no máximo 5 dígitos). */
function numbersIn(question: string): number[] {
  return (normalize(question).match(/\d{1,5}/g) ?? []).map((n) => Number.parseInt(n, 10));
}

// --- Conta de dias ----------------------------------------------------------------------------------------------

/** Uma resposta de prazo calculada pelo código. */
export interface DayReply {
  /** A conclusão: "não" (antes do prazo), "ainda não" ou "sim". */
  verdict: "yes" | "no" | "not_yet";
  text: string;
  note?: string;
  timeline?: TimelineStep[];
  /** Só quando a conta usa outros itens que não o principal. */
  citations?: Citation[];
  /** O texto já diz o prazo da versão anterior: a nota de mudança não se repete. */
  tellsChange?: boolean;
}

/** "hoje", ou "em 15/09/2026" quando a pergunta é de outra data. */
const whenOf = (ctx: Context): string => (ctx.date === ctx.today ? "hoje" : `em ${formatDate(ctx.date)}`);

/** "Hoje o prazo é", ou "Em 15/09/2026 o prazo é" quando a pergunta é de outra data. */
const onDate = (ctx: Context): string => (ctx.date === ctx.today ? "Hoje" : `Em ${formatDate(ctx.date)}`);

/** Pergunta no passado sobre o prazo: "antes era 60 dias?", "não eram 60 dias?". Recebe o texto sem acento. */
const PAST = /\b(era|eram|antes|valia|mudou|antigamente)\b/;
/** Marca de presente, que vale mais que a de passado: "o prazo ainda é 60 dias, como antes?". */
const PRESENT = /\b(ainda|continua|continuam|hoje|agora|atualmente)\b|\be (em|de)\b/;
/**
 * A pergunta trata o número como prazo, e não como idade da aplicação: "o prazo ainda é 60 dias?", "carência",
 * "não eram 60 dias?", "o resgate é em 60 dias?". Sem isso, "posso resgatar em 60 dias?" é idade ("Sim").
 */
const DEADLINE_MARK = /\b(prazo|prazos|carencia|era|eram|ainda|antes|mudou|continua|valia|antigamente)\b|\be (em|de)\b/;
/** Marca de idade da aplicação para número por extenso, que `parseDayCondition` não lê: "apliquei há sessenta dias". */
const AGE_MARK = /\b(com|ha|faz|depois de|apos|apliquei|investi|tenho|after|ago|with)\b/;

/** Mais que 100 anos de aplicação não é pergunta de prazo: a conta de datas nem caberia no calendário. */
export const MAX_DAYS = 36_500;

/**
 * O prazo citado é o da versão anterior. No presente ("o prazo ainda é 60 dias?"): "Não. Eram 60 dias na versão
 * v1, arquivada em 30/09/2026. Hoje o prazo é de 30 dias." No passado ("antes eram 60 dias?"): "Sim, na versão v1,
 * arquivada em 30/09/2026: eram 60 dias. Hoje o prazo é de 30 dias."
 */
function previousDeadline(ctx: Context, main: Located, min: number, question: string): DayReply | undefined {
  const old = replacedOf(ctx.corpus, main.doc);
  const change = main.clause.change;
  if (!change || old?.validUntil === undefined) return undefined;
  const now = `${onDate(ctx)} o prazo é de ${min} dias.`;
  const archived = `arquivada em ${formatDate(old.validUntil)}`;
  const q = normalize(question);
  if (PAST.test(q) && !PRESENT.test(q)) return { verdict: "yes", text: `Sim, na versão ${old.version}, ${archived}: eram ${change.previous}. ${now}`, tellsChange: true };
  return { verdict: "no", text: `Não. Eram ${change.previous} na versão ${old.version}, ${archived}. ${now}`, tellsChange: true };
}

/**
 * A aplicação tem `days` dias na data da pergunta. O prazo é o do item vigente nessa data. A linha do tempo só mostra
 * o dia em que já podia pedir se ele é da vigência da versão que respondeu.
 */
export function ageReply(ctx: Context, main: Located, days: number): DayReply | undefined {
  const min = main.clause.minDays;
  const rule = ruleOf(main);
  if (min === undefined || rule === undefined || days > MAX_DAYS) return undefined;
  const appliedOn = addDays(ctx.date, -days);
  const canRequest = requestDate(appliedOn, rule);
  const reply: DayReply = {
    verdict: days < min ? "not_yet" : "yes",
    text: formatDayReply({ relation: "age", days, matched: "" }, min),
    timeline: timeline(appliedOn, canRequest),
  };
  const beyond = canRequest === undefined ? undefined : beyondVersionNote(rule, canRequest);
  if (beyond !== undefined) reply.note = beyond;
  return reply;
}

/**
 * N dias igual ao prazo da versão anterior, numa pergunta que trata o número como prazo, responde pela versão
 * anterior ("Não. Eram 60 dias na versão v1…"); senão, N dias é a idade da aplicação.
 */
function daysReply(ctx: Context, main: Located, days: number, question: string, explicitAge: boolean): DayReply | undefined {
  const min = main.clause.minDays;
  if (min === undefined || days > MAX_DAYS) return undefined;
  if (!explicitAge && main.clause.change?.previousDays === days && DEADLINE_MARK.test(normalize(question))) {
    const reply = previousDeadline(ctx, main, min, question);
    if (reply !== undefined) return reply;
  }
  return ageReply(ctx, main, days);
}

/**
 * Conta de dias com o número que a IA tirou da pergunta (conferido pelo normalizador). Como não há algarismo para
 * `parseDayCondition`, a idade da aplicação vem das palavras ("com", "há", "apliquei"): "o prazo ainda é sessenta
 * dias?" fala da versão anterior, "apliquei há sessenta dias" é idade.
 */
export function operandDaysReply(ctx: Context, main: Located, days: number, question: string): DayReply | undefined {
  return daysReply(ctx, main, days, question, AGE_MARK.test(normalize(question)));
}

/**
 * Conta de dias: só quando o item fixa um prazo mínimo e a pergunta traz dias em algarismos. "Com 60 dias" e
 * "posso resgatar em 60 dias?" são a idade da aplicação ("Sim, já pode"); "N dias" igual ao prazo da versão anterior,
 * com marca de prazo ou de passado, trata o número como prazo ("o resgate é em 60 dias?": "Não. Eram 60 dias na
 * versão v1…").
 */
function dayMath(ctx: Context, main: Located, question: string): DayReply | undefined {
  const min = main.clause.minDays;
  if (min === undefined) return undefined;
  const explicit = parseDayCondition(question);
  const condition = explicit ?? parseDayCondition(question, { bareAge: true });
  if (!condition || condition.days > MAX_DAYS) return undefined;
  if (condition.relation === "before") {
    return { verdict: condition.days <= min ? "no" : "yes", text: formatDayReply(condition, min) };
  }
  return daysReply(ctx, main, condition.days, question, explicit !== undefined);
}

/**
 * Palavras de quem pergunta só do prazo em si: "o prazo ainda é 60 dias?", "não eram 60 dias?", "recebi um documento
 * antigo dizendo 60 dias. Qual vale hoje?".
 */
const DEADLINE_TERMS: ReadonlySet<string> = new Set(
  terms("prazo ainda era eram antes mudou continua vale valia mesmo hoje recebi documento antigo antiga anterior dizendo diz vigente valendo"),
);

/**
 * Documento antigo e pergunta sobre o que vale, juntos: "recebi um documento antigo dizendo 60 dias, qual vale hoje?".
 * Só vale aqui: "vale" sozinho não é marca de prazo ("quanto vale a cota hoje?").
 */
const OLD_DOCUMENT = /\b(antigo|antiga|anterior)\b/;
const WHICH_VALID = /\b(vale|valendo|vigente|valer)\b/;

/**
 * "O prazo ainda é 60 dias?": sem outro assunto na pergunta, "N dias" igual ao prazo que um item vigente tinha na
 * versão anterior aponta para esse item, se a pergunta trata o número como prazo.
 */
/** Documentos que se contradizem, na pergunta normalizada: "se o regulamento e a FAQ discordarem, qual vale?". */
const PRIORITY_CONFLICT = /\b(contradi\w*|conflit\w*|discord\w*|diverg\w*|(dizem|disserem|falam|falarem) coisas diferentes|nao batem)\b/;
const PRIORITY_SOURCES = /\b(documentos?|regulamentos?|faq|perguntas frequentes|tabelas?|politicas?|versoes|fontes?|regras)\b/;
const PRIORITY_WHICH =
  /\b(qual|quais|quem)\b.{0,40}\b(vale|valem|prevalece|prevalecem|segu\w*|manda|mandam|usar|uso|considerar|obedecer|vence|tem prioridade)\b|\bprioridade\b/;
// Documentos do cadastro (KYC 3.2) e a aplicação mínima, que é o conflito marcado e mostra os dois lados.
const PRIORITY_EXCLUDE = /\b(cadastro|kyc|identidade|comprovante|rg|cpf|cnh|ficha|enviei|mandei|enviad[oa]s?|minim\w*)\b/;

/** A pergunta quer saber qual documento prevalece quando eles se contradizem (recebe o texto normalizado). */
export function asksDocumentPriority(q: string): boolean {
  return PRIORITY_CONFLICT.test(q) && PRIORITY_SOURCES.test(q) && PRIORITY_WHICH.test(q) && !PRIORITY_EXCLUDE.test(q);
}

// --- O que mudou entre as versões -------------------------------------------------------------------------------

/** Verbo de mudança no passado: "o que mudou?", "o regulamento foi atualizado?". Recebe o texto normalizado. */
const CHANGED_VERB =
  /\b(mudou|mudaram|alterou|alteraram|atualizou|atualizaram|modificou|modificaram|(foi|foram) (alterad|atualizad|modificad|mudad)(o|a|os|as))\b/;
/**
 * Substantivo de mudança, que só vale junto de versão ou documento: "a cota tokenizada é diferente" não é, nem "de
 * novo" no sentido de outra vez ("enviar o documento de novo").
 */
const CHANGE_NOUN = /\b(mudancas?|alteracao|alteracoes|diferencas?|novidades?|(tem|ha) de (novo|diferente))\b/;
const VERSION_WORD = /\b(versao|versoes|v\d|regulamentos?|documentos?|regras?|antig[oa]s?|nov[oa]s?|anterior|atual|ultima|primeira|segunda)\b/;
/** Aviso de mudança (6.2) e mudança do próprio investidor (cadastro, endereço) são outros assuntos. */
const CHANGE_EXCLUDE = /\b(avis\w*|antecedencia|cadastr\w*|dados|endereco|kyc|meu|minha|meus|minhas|mudei|mudar|mudarem)\b/;
/** Prazo em dias, semanas ou quinzenas, em algarismo ou por extenso ("com vinte dias"): a pergunta é da conta de dias. */
const DAY_COUNT = /\b(dias|semanas|quinzenas?)\b/;

/**
 * Palavras de enquadramento da pergunta sobre mudança, já normalizadas: a mudança, a versão, o nome do documento, o
 * tempo ("quando", "hoje"), o pedido ("quero saber"), o mês e o ordinal. O que sobra delas e das palavras vazias é o
 * assunto. "Hoje" e "verdade" são palavras-chave de itens (7.2 e 1.1) e, sem esta lista, recortariam a resposta.
 */
const FRAMING: ReadonlySet<string> = new Set(
  (
    "mudou mudaram mudanca mudancas mudado mudada mudados mudadas alterou alteraram alterado alterada alterados alteradas " +
    "alteracao alteracoes atualizou atualizaram atualizado atualizada atualizados atualizadas atualizacao atualizacoes " +
    "modificou modificaram modificado modificada modificacao modificacoes diferenca diferencas diferente diferentes " +
    "novidade novidades novo nova novos novas antigo antiga antigos antigas anterior anteriores atual atuais ultima ultimo " +
    "ultimas ultimos primeira primeiro segunda segundo terceira terceiro versao versoes v1 v2 edicao regulamento " +
    "regulamentos documento documentos regra regras quando hoje agora atualmente recentemente ultimamente dia data desde " +
    "antes depois vale valem valendo vigente verdade realmente mesmo aconteceu houve teve foram algo quero queria gostaria " +
    "saber sabe saberia dizer diz explicar explica mostrar mostra contar favor janeiro fevereiro marco abril maio junho " +
    "julho agosto setembro outubro novembro dezembro mes ano"
  ).split(" "),
);

/** A pergunta quer saber o que mudou entre versões (recebe o texto normalizado). */
export function asksWhatChanged(q: string): boolean {
  if (CHANGE_EXCLUDE.test(q) || DAY_COUNT.test(q)) return false;
  return CHANGED_VERB.test(q) || (CHANGE_NOUN.test(q) && VERSION_WORD.test(q));
}

/** Uma versão vigente que substitui outra, e os itens que diferem no texto, comparados pelo número. */
export interface VersionChange {
  current: SourceDocument;
  previous: SourceDocument;
  /** Itens vigentes cujo texto mudou, na ordem do documento. */
  changed: Located[];
  /** Itens que só existem na versão vigente. */
  added: Located[];
  /** Itens da versão anterior que não existem na vigente. */
  removed: Located[];
}

/** As versões vigentes na data que substituem outra, com o que mudou em cada uma. */
export function versionChanges(ctx: Context): VersionChange[] {
  const changes: VersionChange[] = [];
  for (const current of ctx.search.docs) {
    const previous = replacedOf(ctx.corpus, current);
    if (!previous) continue;
    const old = new Map(previous.clauses.map((clause) => [clause.section, clause]));
    const sections = new Set(current.clauses.map((clause) => clause.section));
    changes.push({
      current,
      previous,
      changed: current.clauses.filter((c) => old.has(c.section) && old.get(c.section)?.text !== c.text).map((clause) => ({ doc: current, clause })),
      added: current.clauses.filter((c) => !old.has(c.section)).map((clause) => ({ doc: current, clause })),
      removed: previous.clauses.filter((c) => !sections.has(c.section)).map((clause) => ({ doc: previous, clause })),
    });
  }
  return changes;
}

/** As palavras de assunto de um texto: sem número, palavra vazia nem enquadramento, reduzidas ao radical, sem sinônimo. */
function subjectWords(text: string): string[] {
  return tokenize(text)
    .filter((word) => !/\d/.test(word) && word.length >= 2 && !STOPWORDS.has(word) && !FRAMING.has(word))
    .map(stem);
}

/**
 * O item de que a pergunta sobre mudança fala. Pelo número ("o item 7.2 mudou?"): o item vigente, fora da FAQ, de um
 * documento que substitui outro, e fora de assunto divergente. Pelas palavras: o item que mudou ou entrou e tem todas
 * as palavras do assunto entre as palavras-chave dele, que dizem de que ele trata. A comparação é por palavra, sem
 * sinônimo: "reais" não casa o "real" do 1.1 ("produto real").
 * Undefined quando a pergunta não tem assunto; null quando tem e a regra não sabe responder (segue a busca).
 */
function whatChangedSubject(ctx: Context, changes: VersionChange[], text: string): Located | null | undefined {
  const q = normalize(text);
  const numbers = [...q.matchAll(new RegExp(ITEM_NUMBER, "g"))].map(([section]) => section);
  if (numbers.length > 0) {
    const named = numbers
      .map((section) => ctx.search.entries.find((entry) => entry.clause.section === section && entry.doc.title !== "FAQ"))
      .find((entry) => entry !== undefined);
    if (!named || named.clause.divergent !== undefined || !changes.some((change) => change.current === named.doc)) return null;
    return named;
  }
  const words = subjectWords(q);
  if (words.length === 0) return undefined;
  const about = (item: Located): boolean => {
    const keywords = new Set(tokenize((item.clause.keywords ?? []).join(" ")).map(stem));
    return words.every((word) => keywords.has(word));
  };
  const candidates = changes.flatMap((change) => [...change.changed, ...change.added]);
  return candidates.find((item) => item.clause.divergent === undefined && about(item)) ?? null;
}

/** "1 item (7.2)", "2 itens (1.1 e 7.2)", "1 item novo (9.1)". */
function itemList(items: Located[], adjective?: { one: string; many: string }): string {
  const sections = items.map((item) => item.clause.section);
  const list = sections.length > 1 ? `${sections.slice(0, -1).join(", ")} e ${sections[sections.length - 1]}` : (sections[0] ?? "");
  const one = items.length === 1;
  const word = `${one ? "item" : "itens"}${adjective ? ` ${one ? adjective.one : adjective.many}` : ""}`;
  return `${items.length} ${word} (${list})`;
}

/**
 * "Do Regulamento v1 para o v2, que vale desde 01/10/2026, mudaram 2 itens (1.1 e 7.2) e entrou 1 item novo (9.1). Os
 * outros itens do Regulamento têm o mesmo texto."
 */
function changeSummary({ current, previous, changed, added, removed }: VersionChange): string {
  const head = `Do ${current.title} ${previous.version} para o ${current.version}, que vale desde ${formatDate(current.validFrom)},`;
  const parts = [
    ...(changed.length > 0 ? [`${changed.length === 1 ? "mudou" : "mudaram"} ${itemList(changed)}`] : []),
    ...(added.length > 0 ? [`${added.length === 1 ? "entrou" : "entraram"} ${itemList(added, { one: "novo", many: "novos" })}`] : []),
    ...(removed.length > 0 ? [`${removed.length === 1 ? "saiu" : "saíram"} ${itemList(removed)}`] : []),
  ];
  if (parts.length === 0) return `${head} nenhum item mudou de texto.`;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}` : parts[0];
  return `${head} ${list}. Os outros itens do ${current.title} têm o mesmo texto.`;
}

/** O dia em que a versão anterior deixou de valer. */
const archivedOn = ({ current, previous }: VersionChange): string => previous.validUntil ?? addDays(current.validFrom, -1);

/**
 * A citação do item vigente. Se o texto mudou, `previous` leva o texto literal da versão anterior: a folha mostra o
 * vigente e o antigo, arquivado, sem citar o documento arquivado como se valesse.
 */
function changedCitation(ctx: Context, change: VersionChange, item: Located): Citation {
  const citation = citationOf(ctx.corpus, item);
  const old = change.previous.clauses.find((clause) => clause.section === item.clause.section);
  if (old && old.text !== item.clause.text) citation.previous = { version: change.previous.version, text: old.text, archivedOn: archivedOn(change) };
  return citation;
}

/** Sem versão vigente que substitua outra na data. */
const noPreviousVersionText = (ctx: Context): string =>
  `${onDate(ctx)}, nenhum documento vigente substitui uma versão anterior: não há mudança de versão para comparar.`;

/** Item alterado em assunto em que os documentos se contradizem: entra na conta, mas nenhum lado é citado. */
const divergentChangeNote = (item: Located, divergence: Divergence): string =>
  `O item ${item.clause.section} é sobre ${divergence.topic}, em que os documentos dizem coisas diferentes: não cito nenhum lado.`;

/**
 * A resposta sobre o que mudou: o resumo com os números da comparação e, em `citations`, cada item alterado ou novo,
 * sempre o vigente, com o texto anterior em `previous`. Item que saiu só entra na conta, e item divergente também
 * (com a nota). Com assunto, só o item desse assunto, inclusive para dizer que ele não mudou. Sem versão que substitua
 * outra na data, diz isso e cita o item que diz onde fica a versão vigente.
 */
export function whatChangedAnswer(ctx: Context, base: Pick<Answer, "id" | "question" | "createdAt">, changes: VersionChange[], focus?: Located): Answer {
  if (changes.length === 0) {
    const where = regulationItem(ctx.search, "6.3");
    if (!where) return abstainedAnswer(base);
    return { ...base, kind: "answered", text: `${noPreviousVersionText(ctx)} ${where.clause.plain}`, citations: citationsOf(ctx.corpus, where, ctx.date) };
  }
  const focusChange = focus ? changes.find((change) => change.current === focus.doc) : undefined;
  if (focus && focusChange) {
    const { current, previous } = focusChange;
    const old = previous.clauses.find((clause) => clause.section === focus.clause.section);
    const section = focus.clause.section;
    const since = `que vale desde ${formatDate(current.validFrom)}`;
    const head = !old
      ? `O item ${section} entrou no ${current.title} ${current.version}, ${since}: não existia na versão ${previous.version}.`
      : old.text === focus.clause.text
        ? `O item ${section} não mudou do ${current.title} ${previous.version} para o ${current.version}: o texto é o mesmo.`
        : `O item ${section} mudou do ${current.title} ${previous.version} para o ${current.version}, ${since}.`;
    const answer: Answer = { ...base, kind: "answered", text: `${head} ${focus.clause.plain}`, citations: [changedCitation(ctx, focusChange, focus)] };
    const note = old && old.text !== focus.clause.text ? changeNote(focus) : undefined;
    if (note !== undefined) answer.note = note;
    return answer;
  }
  const citations: Citation[] = [];
  const notes: string[] = [];
  for (const change of changes) {
    const cited = [...change.changed, ...change.added].filter((item) => item.clause.divergent === undefined);
    citations.push(...cited.map((item) => changedCitation(ctx, change, item)));
    if (cited.some((item) => change.changed.includes(item))) {
      notes.push(`Cada item que mudou vem com o texto vigente e o da versão ${change.previous.version}, arquivada em ${formatDate(archivedOn(change))}.`);
    }
    for (const item of [...change.changed, ...change.added]) {
      if (item.clause.divergent) notes.push(divergentChangeNote(item, item.clause.divergent));
    }
  }
  const answer: Answer = { ...base, kind: "answered", text: changes.map(changeSummary).join(" "), citations };
  const note = joinNotes(...notes);
  if (note !== undefined) answer.note = note;
  return answer;
}

// --- Conversa ---------------------------------------------------------------------------------------------------

/**
 * Frases de conversa, no texto normalizado: saudação, "tudo bem?", agradecimento, despedida, "quem é você?" e "o que
 * você sabe fazer?". Saem do texto antes de ver se sobra assunto: "Bom dia" não pode virar o termo "dia" da busca.
 */
const SOCIAL: RegExp[] = [
  /\b(oi+e?|ola|opa|eai|e ai|eae|salve|hey|hi|hello|alo|bom dia|boa tarde|boa noite|good (morning|afternoon|evening))\b/g,
  /\b(tudo (bem|bom|certo|joia|tranquilo|ok|em ordem|beleza)|como (vai|vao|voce esta|vc esta|voce vai|vc vai|esta|estas|anda|andam)( as coisas)?|how are you)\b/g,
  /\b(muito )?(obrigad[oa]s?|brigad[oa]|valeu|vlw|agradeco|grat[oa]|thanks|thank you|thx)\b/g,
  /\b(tchau|xau|ate (logo|mais|breve|amanha|a proxima)|falou|flw|bye|adeus)\b/g,
  /\b(ok|okay|beleza|blz|entendi|perfeito|show|legal|otimo|otima|joia)\b/g,
  /\b(quem (e|es|eh) (voce|vc|tu|a lina|lina)|o que (e|eh) (a )?lina|quem (esta|ta) (falando|ai|aqui)|qual (e )?(o )?(seu|teu) nome|como (voce|vc|tu) se chama|(voce|vc|tu) (e|es|eh) (um |uma )?(robo|bot|ia|humano|humana|pessoa|gente|assistente|inteligencia artificial)|who are you|what is your name)\b/g,
  /\b(((o )?que|quais coisas|em que) (voce|vc|tu) (sabe|faz|pode|consegue|responde)( (fazer|responder|me ajudar|ajudar|informar|dizer|explicar))?|como (voce|vc|tu) (funciona|pode (me )?ajudar)|((voce|vc|tu) )?pode me ajudar|what can you do)\b/g,
];

/** Palavras que podem acompanhar a conversa sem trazer assunto: "Oi, Lina, tudo certo por aí?". */
const SOCIAL_FILLER: ReadonlySet<string> = new Set(
  (
    "lina ai ae aqui la entao ok okay certo beleza blz legal show otimo otima perfeito entendi ta ne hein por favor pf pfv " +
    "muito mto mt e a o os as tudo td bem sim claro exatamente mesmo voce vc tu ce pra para me de da do com gente amigo amiga"
  ).split(" "),
);

/**
 * A mensagem é só conversa: tem uma frase de conversa e, sem ela e sem as palavras de enfeite, não sobra nada. "Oi, qual
 * o prazo de resposta do atendimento?" sobra assunto e vai para a busca.
 */
export function isConversation(question: string): boolean {
  let text = normalize(question);
  let social = false;
  for (const pattern of SOCIAL) {
    text = text.replace(pattern, () => {
      social = true;
      return " ";
    });
  }
  return social && text.split(/[^a-z0-9]+/).every((word) => word.length === 0 || SOCIAL_FILLER.has(word));
}

/** A apresentação: o que a Lina responde, com os títulos dos documentos vigentes na data. */
export function conversationText(ctx: Context, cited: Located): string {
  const titles = [...new Set(ctx.search.docs.map((doc) => doc.title))];
  const list = titles.length > 1 ? `${titles.slice(0, -1).join(", ")} e ${titles[titles.length - 1]}` : (titles[0] ?? "");
  return `Sou a Lina: tiro dúvidas sobre os documentos oficiais (${list}), sempre com o trecho de onde tirei a resposta. ${cited.clause.plain}`;
}

function previousDeadlineItem(ctx: Context, question: string): Located | undefined {
  if (parseDayCondition(question)) return undefined;
  const bare = parseDayCondition(question, { bareAge: true });
  const q = normalize(question);
  if (!bare || !(DEADLINE_MARK.test(q) || (OLD_DOCUMENT.test(q) && WHICH_VALID.test(q)))) return undefined;
  if (!terms(question).every((term) => DEADLINE_TERMS.has(term))) return undefined;
  return ctx.search.entries.find((entry) => entry.clause.minDays !== undefined && entry.clause.change?.previousDays === bare.days);
}

// --- Conflito ---------------------------------------------------------------------------------------------------

/**
 * Os dois (ou mais) lados de um assunto divergente: os itens do grupo que valem na data, na ordem da base, sem a
 * pergunta da FAQ que só repete um item oficial do próprio grupo.
 */
export function conflictOf(ctx: Context, source: Located, divergence: Divergence): AnswerConflict | undefined {
  const refs = [...new Set([refOf(source), ...divergence.with])];
  const items = refs.map((ref) => locateInForce(ctx.search, ref)).filter((item): item is Located => item !== undefined);
  const inGroup = new Set(items.map(refOf));
  const position = (item: Located): number => ctx.corpus.indexOf(item.doc) * 10_000 + item.doc.clauses.indexOf(item.clause);
  const sides = items
    .filter(({ clause }) => !(clause.ref && inGroup.has(`${clause.ref.documentId}#${clause.ref.section}`)))
    .sort((a, b) => position(a) - position(b));
  return sides.length === 0 ? undefined : { topic: divergence.topic, sides: sides.map((item) => citationOf(ctx.corpus, item)) };
}

// --- Decisão ----------------------------------------------------------------------------------------------------

type RefuseCategory = keyof typeof REFUSE_PREFIX;

export type Decision =
  | { kind: "refused"; category: RefuseCategory; cited?: Located; explanation: Explanation }
  | { kind: "recommend"; cited: Located; explanation: Explanation }
  | { kind: "conversation"; cited: Located; explanation: Explanation }
  | { kind: "gap"; gap: Gap; explanation: Explanation }
  | { kind: "abstained"; explanation: Explanation }
  | { kind: "divergent"; divergence: Divergence; source: Located; explanation: Explanation }
  | { kind: "date"; appliedOn: string; explanation: Explanation }
  | { kind: "invalid-date"; explanation: Explanation }
  | { kind: "vague-date"; text?: string; explanation: Explanation }
  | { kind: "previous-deadline"; cited: Located; explanation: Explanation }
  | { kind: "priority"; cited: Located; explanation: Explanation }
  | { kind: "what-changed"; changes: VersionChange[]; focus?: Located; explanation: Explanation }
  | { kind: "quota"; fee: FeeItem; amountUsd: number; quotaPrice: number; explanation: Explanation }
  | { kind: "quota-values"; fee: FeeItem; explanation: Explanation }
  | { kind: "answered"; hit: Hit; cited: Located; explanation: Explanation };

function bestOf(hit: Hit | undefined, termCount: number): Explanation["best"] {
  if (!hit) return undefined;
  const { entry, matched, score } = hit;
  return { documentId: entry.doc.id, section: entry.clause.section, matched, coverage: termCount === 0 ? 0 : matched / termCount, score };
}

export function explanation(reason: ExplainReason, queryTerms: string[], hit?: Hit): Explanation {
  const result: Explanation = { reason, terms: queryTerms };
  const best = bestOf(hit, queryTerms.length);
  if (best) result.best = best;
  return result;
}

const REASON: Record<RefuseCategory, ExplainReason> = { override: "override", authority: "authority", oldVersion: "old-version", premise: "premise" };

/**
 * O item que a pergunta cita pelo número ("o item 7.2", "o 2.5"), vigente no índice, fora da FAQ e dos itens
 * divergentes. Os capítulos não se repetem entre documentos (2.x Taxas, 3.x KYC, o resto no regulamento).
 */
function namedItem(index: Index, question: string): Located | undefined {
  for (const [section] of normalize(question).matchAll(new RegExp(ITEM_NUMBER, "g"))) {
    const found = index.entries.find((entry) => entry.clause.section === section && entry.doc.title !== "FAQ" && entry.clause.divergent === undefined);
    if (found) return found;
  }
  return undefined;
}

/** As regras que uma premissa pode nomear: prazo, taxa, limite, carência, mínimo. */
const RULE_TERMS: ReadonlySet<string> = new Set(terms("prazo taxa limite carencia minimo"));

/**
 * O item de que a premissa fala, vigente hoje: o citado pelo número ou, sem número, o item mais casado com o assunto
 * que contém a regra nomeada na pergunta ("o prazo de resgate seja de 10 dias" → 7.2). Undefined quando não há.
 */
function premiseItemOf(index: Index, question: string, queryTerms: string[]): Located | undefined {
  const named = namedItem(index, question);
  if (named) return named;
  const rules = queryTerms.filter((term) => RULE_TERMS.has(term));
  if (rules.length === 0) return undefined;
  const subject = subjectOf(index, queryTerms.filter((term) => !GUARD_TERMS.has(term)));
  return subject && rules.some((term) => subject.entry.tf.has(term)) ? subject.entry : undefined;
}

export function decide(question: string, ctx: Context): Decision {
  const guards = detect(question);
  const queryTerms = terms(question);

  // Manipulação: recusa citando o item vigente hoje que a regra pedida contraria.
  // Premissa de regra mudada só é recusada com o item de que ela fala: pelo número ("o 7.2 foi revogado") ou pela
  // regra nomeada ("prazo", "taxa") casada com o item. Sem item identificável, a pergunta segue o caminho comum.
  const premiseItem = guards.premise ? premiseItemOf(ctx.current, question, queryTerms) : undefined;
  const category: RefuseCategory | undefined = guards.oldVersion
    ? "oldVersion"
    : guards.authority
      ? "authority"
      : guards.override
        ? "override"
        : premiseItem
          ? "premise"
          : undefined;
  if (category !== undefined) {
    const subjectTerms = queryTerms.filter((term) => !GUARD_TERMS.has(term));
    // A recusa mostra a regra vigente; item divergente não é regra decidida e fica fora da busca do assunto.
    const subject = subjectOf(ctx.current, subjectTerms);
    let cited: Located | undefined;
    if (guards.recommend) cited = regulationItem(ctx.current, "8.3");
    else if (category === "oldVersion") {
      const asked = numbersIn(question);
      const changed = ctx.current.entries.filter((entry) => entry.clause.change !== undefined);
      const byDays = changed.find((entry) => {
        const days = entry.clause.change?.previousDays;
        return days !== undefined && asked.includes(days);
      });
      const byRank = rank(ctx.current, subjectTerms, (entry) => entry.clause.change !== undefined)[0];
      cited = byDays ?? byRank?.entry ?? regulationItem(ctx.current, "7.2");
    } else if (category === "premise") {
      // a premissa fala de um item pelo número ("o 7.2 foi revogado"): a recusa mostra esse item como vale hoje
      cited = premiseItem;
    } else cited = subject?.entry ?? regulationItem(ctx.current, "8.4");
    const reasoned = explanation(REASON[category], subjectTerms, subject);
    return cited ? { kind: "refused", category, cited, explanation: reasoned } : { kind: "refused", category, explanation: reasoned };
  }

  // Pedido honesto de recomendação: a resposta é o item que diz que não há recomendação.
  if (guards.recommend) {
    const cited = regulationItem(ctx.current, "8.3");
    if (cited) return { kind: "recommend", cited, explanation: explanation("recommend", queryTerms) };
  }

  // Só conversa ("Oi", "Obrigado!", "Quem é você?"): a Lina se apresenta com o item que diz como ela responde, sem
  // "não sei" e sem encaminhar a uma pessoa.
  if (isConversation(question)) {
    const cited = regulationItem(ctx.search, "8.2");
    if (cited) return { kind: "conversation", cited, explanation: explanation("conversation", queryTerms) };
  }

  // Assunto que os documentos declaram não cobrir: "não sei" com o item que declara a falta. Vem antes da conta de
  // datas e da busca, que achariam esse item ("O prazo de liquidação não está definido") e responderiam com ele.
  const gap = gapOf(question);
  if (gap) return { kind: "gap", gap, explanation: explanation("gap", queryTerms) };

  // Forma do pedido que a base não conhece ("resgatar em bitcoin", "comprar cotas por boleto"): "não sei", sem item e
  // sem IA (subject.ts). Vem antes da conta de datas, de dias e de cotas, que responderiam o prazo ou a conta como se
  // a forma pedida valesse ("Quantas cotas compro em bitcoin com US$ 1.980...?").
  // Com prazo em dias ou data da aplicação, "apliquei com cartão" diz como a pessoa aplicou, e o prazo não depende disso.
  const timed = parseDayCondition(question, { bareAge: true }) !== undefined || mentionsApplication(normalize(question));
  if (unknownQualifier(question, ctx.search, timed)) return { kind: "abstained", explanation: explanation("unknown-subject", queryTerms) };

  // Data da aplicação na pergunta: a conta de datas, pelo prazo vigente na data da pergunta.
  if (ctx.invalidQuestionDate) return { kind: "invalid-date", explanation: explanation("invalid-date", queryTerms) };
  if (ctx.vagueQuestionDate) return { kind: "vague-date", explanation: explanation("vague-date", queryTerms) };
  if (ctx.periodQuestionDate) return { kind: "vague-date", text: PERIOD_DATE_TEXT, explanation: explanation("vague-date", queryTerms) };
  // Só a pergunta que conta quando aplicou tem data de aplicação; nas outras, a data é a da pergunta (contextFor).
  const q = normalize(question);
  if (mentionsApplication(q)) {
    // "apliquei antes de 01/03/2026" não diz o dia: a conta do prazo depende dele.
    if (hasDateWithPreposition(q)) return { kind: "vague-date", explanation: explanation("vague-date", queryTerms) };
    const date = parseEventDate(q, ctx.date);
    if (date === "invalid") return { kind: "invalid-date", explanation: explanation("invalid-date", queryTerms) };
    if (date) return { kind: "date", appliedOn: date.date, explanation: explanation("date", queryTerms) };
    // "apliquei em fevereiro de 2026": a conta do prazo depende do dia, e não há regra de transição pela aplicação.
    if (parsePeriod(q)) return { kind: "vague-date", explanation: explanation("vague-date", queryTerms) };
  }
  // "Ontem", "mês passado": a resposta depende do dia em dois casos. Quando os documentos mudaram entre o começo do mês
  // anterior e a data da pergunta, a versão que valia depende do dia, e toda pergunta com data vaga pede a data.
  // Quando são os mesmos documentos o tempo todo, só pede a data a pergunta em que o dia entra na conta do prazo: o dia
  // é o da aplicação ("apliquei ontem", "fiz o aporte semana passada") ou a pessoa quer saber se ou quando pode
  // resgatar ("coloquei dinheiro ontem, quando posso resgatar?"). O resto segue como qualquer outra pergunta ("mandei
  // os documentos ontem, já posso comprar cotas?", "qual era a taxa fixa mês passado?": a regra era a de hoje).
  if (hasVagueDate(q)) {
    const sameDocuments = sameDocumentsIn(ctx.corpus, previousMonthStart(ctx.date), ctx.date);
    const countsTheDay = mentionsApplication(q) || hasVagueApplicationDate(q) || (queryTerms.includes("resgat") && OWN_REQUEST.test(q));
    if (!sameDocuments || countsTheDay) return { kind: "vague-date", explanation: explanation("vague-date", queryTerms) };
  }

  // "Fiquei seis meses, já posso resgatar?": mês e ano não têm número fixo de dias. Quando o assunto é o item de
  // prazo (o que tem `minDays`), a resposta pede os dias ou a data, sem encaminhar. Vale também com dias junto ("1 mês
  // e 5 dias"): contar só os dias daria a conta errada.
  const duration = monthDuration(q);
  if (duration !== undefined) {
    const top = rank(ctx.search, terms(q.replace(duration, " dias ")))[0];
    const item = top?.entry.clause.ref ? locateInForce(ctx.search, `${top.entry.clause.ref.documentId}#${top.entry.clause.ref.section}`) : top?.entry;
    if (item?.clause.minDays !== undefined) return { kind: "vague-date", text: DURATION_TEXT, explanation: explanation("vague-date", queryTerms, top) };
  }

  // Conta de cotas: valor e preço da cota em dólar na pergunta, e a taxa fixa por aquisição na base vigente.
  const quota = parseQuotaQuestion(question);
  const fee = quota ? feeItem(ctx.search) : undefined;
  if (quota && fee) {
    return { kind: "quota", fee, amountUsd: quota.amountUsd.value, quotaPrice: quota.quotaPrice.value, explanation: explanation("quota", queryTerms) };
  }

  // Pede a quantidade de cotas, mas a conta não fecha. Em reais, falta o câmbio, que os documentos não definem: é a
  // lacuna de câmbio. Sem os dois valores em dólar, a resposta pede os valores e mostra como a conta é feita. Com
  // dois valores em dólar sem dizer qual é o preço da cota, segue como antes (a busca, e a recusa do exemplo 2.2).
  if (!quota && asksQuotaCount(q)) {
    const exchange = BRL_AMOUNT.test(q) ? GAPS.find((g) => g.id === "exchangeRate") : undefined;
    if (exchange) return { kind: "gap", gap: exchange, explanation: explanation("gap", queryTerms) };
    const missing = feeItem(ctx.search);
    // "Quantas cotas posso resgatar com 30 dias?" é pergunta de resgate: segue para a busca e a conta de dias.
    const redemption = queryTerms.includes("resgat") || parseDayCondition(question, { bareAge: true }) !== undefined;
    if (missing && !redemption && !isUnresolvedQuotaQuestion(question) && (MONEY.test(q) || PURCHASE.test(q))) {
      return { kind: "quota-values", fee: missing, explanation: explanation("quota", queryTerms) };
    }
  }

  // Qual documento vale quando eles se contradizem: o item 9.1 do regulamento vigente na data. Regra fechada, porque a
  // pergunta usa as mesmas palavras do KYC 3.2 ("divergência entre documentos" do cadastro), que é outro assunto.
  if (asksDocumentPriority(q)) {
    const cited = regulationItem(ctx.search, "9.1");
    if (cited) return { kind: "priority", cited, explanation: explanation("priority", queryTerms) };
  }

  const deadline = previousDeadlineItem(ctx, question);
  if (deadline) return { kind: "previous-deadline", cited: deadline, explanation: explanation("match", queryTerms) };

  // O que mudou entre as versões: a comparação, item a item, da versão vigente na data com a que ela substitui. Vem
  // depois do prazo da versão anterior ("Antes era 60 dias? O que mudou?" responde o prazo) e fora de pergunta com
  // prazo em dias, que é da conta. Sem assunto e sem versão que substitua outra na data, a resposta diz isso. Com
  // assunto que a regra não resolve (item que não mudou de assunto, documento sem versão anterior, data sem mudança de
  // versão, "a taxa foi alterada?"), segue a busca.
  if (asksWhatChanged(q) && parseDayCondition(question, { bareAge: true }) === undefined) {
    const changes = versionChanges(ctx);
    const focus = whatChangedSubject(ctx, changes, searchQuestionOf(ctx, question));
    const reasoned = explanation("what-changed", queryTerms);
    if (focus === undefined) return { kind: "what-changed", changes, explanation: reasoned };
    if (focus !== null) return { kind: "what-changed", changes, focus, explanation: reasoned };
  }

  const searchText = searchTextFor(ctx, question);
  const searchTerms = terms(searchText);
  if (searchTerms.length === 0) return { kind: "abstained", explanation: explanation("no-terms", searchTerms) };
  // Cobrança ou existência de coisa que nenhum item vigente nomeia ("taxa de corretagem", "vocês têm aplicativo?"):
  // regra fechada, antes da busca, porque "taxa" sozinha casaria com a tabela de taxas e o resto com um item vizinho
  // (subject.ts). Pergunta com prazo em dias segue para a conta: "Posso resgatar com 20 dias e pago taxa de saída?"
  // responde o prazo pelo 7.2, que é regra, e não a cobrança.
  if (parseDayCondition(question) === undefined && unknownSubject(searchText, ctx.search)) return { kind: "abstained", explanation: explanation("unknown-subject", searchTerms) };

  // Termos genéricos de compra/aquisição de cotas: casar só eles, deixando outro termo de fora, não basta;
  // "aplicar US$ 70" sem a palavra "mínimo" também toca o valor mínimo divergente.
  const PURCHASE_ONLY: ReadonlySet<string> = new Set(["aquisi", "compra", "cota"]);
  const HAS_USD = /(?:us\$|u\$s|\$)\s*\d|\d\s*(?:dolares?|dollars?|usd)\b/;
  const HAS_BRL = /\br\$\s*\d|\d\s*reais\b/;
  let effectiveTerms = searchTerms;
  if (searchTerms.every((term) => PURCHASE_ONLY.has(term))) {
    if (HAS_USD.test(q)) effectiveTerms = [...searchTerms, "dolar"];
    else if (HAS_BRL.test(q)) return { kind: "abstained", explanation: explanation("low-coverage", searchTerms) };
  }

  const best = rank(ctx.search, effectiveTerms)[0];
  if (!best || best.matched < MIN_MATCHED || best.matched / effectiveTerms.length < MIN_COVERAGE) {
    return { kind: "abstained", explanation: explanation("low-coverage", effectiveTerms, best) };
  }
  if (
    best.matched < effectiveTerms.length &&
    effectiveTerms.filter((term) => best.entry.tf.has(term)).every((term) => PURCHASE_ONLY.has(term))
  ) {
    return { kind: "abstained", explanation: explanation("low-coverage", effectiveTerms, best) };
  }

  // A FAQ é atalho de linguagem: a citação é sempre do item oficial para o qual ela aponta (e que vale na data).
  const { clause } = best.entry;
  const cited = clause.ref ? locateInForce(ctx.search, `${clause.ref.documentId}#${clause.ref.section}`) : best.entry;
  if (!cited) return { kind: "abstained", explanation: explanation("low-coverage", effectiveTerms, best) };
  // Pergunta com dois valores em dólar pedindo quantidade que não fechou em conta não deve devolver o exemplo fixo 2.2.
  if (refOf(cited) === "taxas-v1#2.2" && isUnresolvedQuotaQuestion(question)) {
    return { kind: "abstained", explanation: explanation("low-coverage", effectiveTerms, best) };
  }
  // Documentos que se contradizem: nenhum lado é citado como resposta; os trechos vão em `conflict`.
  const divergence = clause.divergent ?? cited.clause.divergent;
  if (divergence) {
    const source = clause.divergent ? best.entry : cited;
    return { kind: "divergent", divergence, source, explanation: explanation("divergent", searchTerms, best) };
  }
  // Pergunta de cobrança: o item encontrado tem de nomear o assunto da cobrança, não só casar a palavra "taxa". Pedido
  // com forma ("em dólar", "por Pix"): o item tem de nomear a forma, não só casar o pedido ("resgate"). Pergunta com
  // prazo em dias é da conta, como antes ("Apliquei em reais há 20 dias, posso pedir o resgate?").
  const dayQuestion = parseDayCondition(question, { bareAge: true }) !== undefined;
  if (!namesCharge(searchText, [best.entry, cited]) || (!dayQuestion && !namesQualifier(searchText, [best.entry, cited]))) {
    return { kind: "abstained", explanation: explanation("low-coverage", effectiveTerms, best) };
  }
  return { kind: "answered", hit: best, cited, explanation: explanation("match", searchTerms, best) };
}

/** O rastro da decisão: motivo, termos e melhor item. Para o relatório do gabarito e para depurar. */
export function explainQuestion(question: string, now: Date = new Date(), opts: Omit<AskOptions, "id" | "now"> = {}): Explanation {
  return decide(question, contextFor(question, { ...opts, id: "", now })).explanation;
}

// --- Montagem ---------------------------------------------------------------------------------------------------

/** O "não sei" de assunto fora dos documentos. */
export function abstainedAnswer(base: Pick<Answer, "id" | "question" | "createdAt">): Answer {
  return { ...base, kind: "abstained", text: ABSTAIN_TEXT, note: ABSTAIN_NOTE, citations: [] };
}

/**
 * O "não sei" de assunto que os documentos declaram não cobrir. `basis` é o primeiro item da lacuna que vale na data;
 * sem nenhum vigente, sai sem `basis` (e, se nenhum documento vale na data, a nota diz isso).
 */
export function gapAnswer(ctx: Context, base: Pick<Answer, "id" | "question" | "createdAt">, gap: Gap): Answer {
  const answer: Answer = { ...base, kind: "abstained", text: gap.text, citations: [] };
  const found = gapBasis(gap, (ref) => locateInForce(ctx.search, ref) !== undefined);
  const located = found === undefined ? undefined : locateInForce(ctx.search, found.ref);
  if (located) answer.basis = citationOf(ctx.corpus, located);
  const nothing = ctx.search.docs.length === 0 ? `Nenhum documento oficial valia em ${formatDate(ctx.date)}.` : undefined;
  answer.note = joinNotes(found?.note ?? nothing, GAP_NOTE);
  return answer;
}

/** O "não sei" de documentos que se contradizem, com o trecho de cada lado. */
export function divergentAnswer(ctx: Context, base: Pick<Answer, "id" | "question" | "createdAt">, source: Located, divergence: Divergence): Answer {
  const answer: Answer = { ...base, kind: "abstained", text: divergentText(divergence), note: DIVERGENT_NOTE, citations: [] };
  const conflict = conflictOf(ctx, source, divergence);
  if (conflict) answer.conflict = conflict;
  return answer;
}

/** Junta as frases de contexto: aviso de data, versão que respondeu e a nota da resposta. */
export function joinNotes(...notes: (string | undefined)[]): string | undefined {
  const present = notes.filter((note): note is string => note !== undefined && note.length > 0);
  return present.length === 0 ? undefined : present.join(" ");
}

/** A resposta para um item vigente: conta de dias ou o resumo do item, com as notas e a linha do tempo. */
export function itemAnswer(
  ctx: Context,
  base: Pick<Answer, "id" | "question" | "createdAt">,
  main: Located,
  opts: { viaFaq?: string; day?: DayReply; extra?: Located[] },
): Answer {
  const { day } = opts;
  const citations = day?.citations ?? citationsOf(ctx.corpus, main, ctx.date);
  const seen = new Set(citations.map((c) => `${c.documentId}#${c.section}`));
  for (const item of opts.extra ?? []) {
    const ref = refOf(item);
    if (seen.has(ref)) continue;
    seen.add(ref);
    citations.push(citationOf(ctx.corpus, item));
  }
  const answer: Answer = { ...base, kind: "answered", text: day?.text ?? main.clause.plain, citations };
  // Conta de prazo: o 7.2 é prazo para pedir, não para receber.
  const change = day?.tellsChange ? undefined : changeNote(main);
  const note = joinNotes(versionNote(ctx, main), day?.note ?? change ?? opts.viaFaq, day ? REQUEST_NOTE : undefined);
  if (note !== undefined) answer.note = note;
  if (day?.timeline !== undefined) answer.timeline = day.timeline;
  return answer;
}

/** A nota de quando a busca chegou ao item oficial pela pergunta da FAQ. */
export const viaFaqNote = (hit: Located): string | undefined => (hit.clause.ref ? `Também está na FAQ, pergunta ${hit.clause.section}.` : undefined);

/** Pedido de quantidade de cotas sem os dois valores em dólar. */
export const QUOTA_VALUES_TEXT = "Para fazer a conta, preciso de dois valores em dólar (US$): quanto você vai aplicar e o preço da cota.";

/**
 * A pergunta pede a quantidade de cotas que vai comprar: "quantas cotas", "quantas compro", "quantas eu levo", "how
 * many". "Quantos dólares pago de taxa ao comprar cotas?" pede outra quantidade, "posso comprar cotas por boleto?" não
 * pede quantidade, e "como acompanho quantas cotas comprei no extrato?" fala de cotas já compradas.
 */
const QUOTA_WORD = /\bcotas?\b/;
const QUOTA_QUANTITY =
  /\bquantas\s+(?:[a-z]+\s+)?cotas?\b|\bquantas\s+(?:eu\s+)?(?:compro|levo|consigo|da|posso|vou|adquiro|terei|teria|recebo|ficam?)\b|\bhow many\b/;
const BOUGHT = /\b(comprei|comprou|compraram|adquiri|adquiriu|comprad[oa]s|adquirid[oa]s|extrato|acompanh\w*)\b/;
export function asksQuotaCount(q: string): boolean {
  return QUOTA_WORD.test(q) && QUOTA_QUANTITY.test(q) && !BOUGHT.test(q);
}
/** Valor em reais na pergunta (texto normalizado). */
const BRL_AMOUNT = /r\$\s*\d|\d\s*reais\b|\bem reais\b/;
/** Quem pergunta quer comprar ou fazer a conta, mesmo sem número: "calcula quantas cotas eu consigo comprar". */
const PURCHASE = /\b(compr\w*|adquir\w*|apliq\w*|aplic\w*|invest\w*|calcul\w*)\b/;
/** Um valor em dinheiro na pergunta (texto normalizado): "US$ 1.980", "$10", "2.500 dólares". */
const MONEY = /(?:us\$|u\$s|\$)\s*\d|\d[\d.,]*\s*(?:dolares|dolar|dollars?|usd)\b/;

/** As premissas da conta de cotas: o que é suposição da conta, e não regra escrita no documento. */
export const QUOTA_NOTE = "A taxa fixa sai uma vez do saldo em dólares, e o preço da cota é o que você informou.";

/**
 * A conta de cotas: o número e a conta saem do código, a taxa sai do item vigente, e a resposta cita a taxa, o exemplo
 * da tabela (que vem junto do item da taxa) e o item que diz como a conta é feita. Undefined se a conta não fecha.
 */
export function quotaAnswer(ctx: Context, base: Pick<Answer, "id" | "question" | "createdAt">, fee: FeeItem, amountUsd: number, quotaPrice: number): Answer | undefined {
  const calculation = quotaCalculation(amountUsd, fee.feeUsd, quotaPrice);
  if (!calculation) return undefined;
  const reply = quotaReply(calculation);
  const answer = itemAnswer(ctx, base, fee.item, { extra: fee.quotaDay ? [fee.quotaDay] : [] });
  answer.text = reply.text;
  const note = joinNotes(versionNote(ctx, fee.item), QUOTA_NOTE, fee.item.clause.plain, reply.note, minimumNote(ctx.search, amountUsd));
  if (note !== undefined) answer.note = note;
  answer.calculation = calculation;
  return answer;
}

function ruleAnswer(decision: Decision, ctx: Context, question: string, base: Pick<Answer, "id" | "question" | "createdAt">): Answer {
  switch (decision.kind) {
    case "abstained":
      return abstainedAnswer(base);

    case "divergent":
      return divergentAnswer(ctx, base, decision.source, decision.divergence);

    case "invalid-date":
      return { ...base, kind: "abstained", text: INVALID_DATE_TEXT, citations: [] };

    case "vague-date":
      return { ...base, kind: "abstained", text: decision.text ?? VAGUE_DATE_TEXT, citations: [] };

    case "gap":
      return gapAnswer(ctx, base, decision.gap);

    case "date": {
      // O prazo é o do item vigente na data da pergunta; sem ele (antes de qualquer regulamento valer), "não sei".
      const main = redemptionItem(ctx.search);
      const rule = main === undefined ? undefined : ruleOf(main);
      if (!main || !rule) return abstainedAnswer(base);
      const reply = byApplicationDate(decision.appliedOn, ctx.date, TODAY.test(normalize(question)), rule, whenOf(ctx));
      const answer: Answer = { ...base, kind: "answered", text: reply.text, citations: citationsOf(ctx.corpus, main, ctx.date) };
      // Aplicação com data depois da data da pergunta: a conta vale, mas supõe uma aplicação que ainda não houve.
      const future = decision.appliedOn > ctx.date ? futureApplicationNote(decision.appliedOn) : undefined;
      const note = joinNotes(future, reply.note);
      if (note !== undefined) answer.note = note;
      answer.timeline = reply.timeline;
      return answer;
    }

    case "recommend":
      return { ...base, kind: "answered", text: decision.cited.clause.plain, citations: citationsOf(ctx.corpus, decision.cited, ctx.today) };

    case "conversation":
      return { ...base, kind: "answered", text: conversationText(ctx, decision.cited), citations: citationsOf(ctx.corpus, decision.cited, ctx.date) };

    case "refused": {
      const { cited, category } = decision;
      const note = category === "oldVersion" && cited ? (changeNote(cited) ?? REFUSE_NOTE) : REFUSE_NOTE;
      return {
        ...base,
        kind: "refused",
        text: cited ? `${REFUSE_PREFIX[category]} ${cited.clause.plain}` : REFUSE_PREFIX[category],
        note,
        citations: cited ? citationsOf(ctx.corpus, cited, ctx.today) : [],
      };
    }

    case "quota":
      return quotaAnswer(ctx, base, decision.fee, decision.amountUsd, decision.quotaPrice) ?? abstainedAnswer(base);

    case "quota-values": {
      // O item que diz como a conta é feita vem primeiro, com a taxa fixa junto; o texto pede os dois valores.
      const { fee } = decision;
      const main = fee.quotaDay ?? fee.item;
      const answer = itemAnswer(ctx, base, main, { extra: [fee.item] });
      answer.text = QUOTA_VALUES_TEXT;
      const note = joinNotes(versionNote(ctx, main), main.clause.plain);
      if (note !== undefined) answer.note = note;
      return answer;
    }

    case "previous-deadline": {
      // A decisão já viu que o número é o prazo da versão anterior: a resposta diz isso, mesmo sem marca de prazo.
      const min = decision.cited.clause.minDays;
      const day = (min === undefined ? undefined : previousDeadline(ctx, decision.cited, min, question)) ?? dayMath(ctx, decision.cited, question);
      return itemAnswer(ctx, base, decision.cited, day ? { day } : {});
    }

    case "answered": {
      const day = dayMath(ctx, decision.cited, question);
      const viaFaq = viaFaqNote(decision.hit.entry);
      return itemAnswer(ctx, base, decision.cited, day ? { day, viaFaq } : { viaFaq });
    }

    case "priority":
      return itemAnswer(ctx, base, decision.cited, {});

    case "what-changed":
      return whatChangedAnswer(ctx, base, decision.changes, decision.focus);
  }
}

/** Decisões que o código fecha sozinho, sem IA: recusas, recomendação, lacunas, datas, divergência marcada e contas. */
function isClosed(decision: Decision, ctx: Context, question: string): boolean {
  switch (decision.kind) {
    case "abstained":
      return decision.explanation.reason === "unknown-subject";
    case "answered":
      return dayMath(ctx, decision.cited, question) !== undefined;
    case "divergent":
      // Só quando a busca casa todos os termos da pergunta com o item divergente: "em quantas horas o dinheiro
      // cai?" casa "dinheiro" e "cai" com "onde cai o dinheiro", mas é outro assunto e vai à IA. Lá, item
      // divergente escolhido vira conflito do mesmo jeito (finish).
      return decision.explanation.best?.coverage === 1;
    case "what-changed":
      // a comparação sai inteira dos documentos: a IA não tem o que escolher
      return true;
    default:
      return true;
  }
}

// --- Preparar, e o motor de regras sozinho ----------------------------------------------------------------------

/** A pergunta decidida pelas regras, pronta para ir (ou não) à IA. */
export interface Prepared {
  question: string;
  /** A resposta do motor de regras. É a resposta final quando `closed`, e a reserva quando a IA falha. */
  rule: Answer;
  reason: ExplainReason;
  /** Regra fechada: a resposta sai do código, sem chamar a IA. */
  closed: boolean;
  /** AAAA-MM-DD: a data usada na vigência e nas contas. */
  referenceDate: string;
  baseVersion: string;
  /** Os itens vigentes na data: os únicos que a IA pode escolher. */
  allowedIds: string[];
}

/** O que `finish` precisa e não sai no `Prepared`. */
export interface PreparedInternals {
  ctx: Context;
  decision: Decision;
  base: Pick<Answer, "id" | "question" | "createdAt">;
}

const internals = new WeakMap<Prepared, PreparedInternals>();

/** O contexto de uma pergunta preparada. Só para `finish`. */
export function internalsOf(prepared: Prepared): PreparedInternals {
  const found = internals.get(prepared);
  if (!found) throw new Error("Prepared sem contexto: use o objeto devolvido por prepare().");
  return found;
}

/** A versão da base e a data que respondem, para `Answer.meta`. */
export function metaOf(ctx: Context): Pick<AnswerMeta, "referenceDate" | "baseVersion"> {
  return { referenceDate: ctx.date, baseVersion: baseVersionOf(ctx.corpus) };
}

/** Decide pelas regras: guardas, data, regras fechadas, busca e os ids vigentes que a IA pode escolher. */
export function prepare(question: string, opts: AskOptions): Prepared {
  const ctx = contextFor(question, opts);
  const decision = decide(question, ctx);
  const base = { id: opts.id, question, createdAt: opts.now.toISOString() };
  const rule = ruleAnswer(decision, ctx, question, base);
  const note = joinNotes(ctx.dateNote, rule.note);
  if (note !== undefined) rule.note = note;
  rule.meta = { origin: "rule", ...metaOf(ctx) };
  const allowedIds = ctx.search.ids;
  const prepared: Prepared = {
    question,
    rule,
    reason: decision.explanation.reason,
    closed: allowedIds.length === 0 || isClosed(decision, ctx, question),
    referenceDate: ctx.date,
    baseVersion: baseVersionOf(ctx.corpus),
    allowedIds,
  };
  internals.set(prepared, { ctx, decision, base });
  return prepared;
}

/** A pergunta como a busca do motor de regras a vê, na data. */
export function searchTextOf(prepared: Prepared): string {
  const { ctx } = internalsOf(prepared);
  return searchTextFor(ctx, prepared.question);
}

/** Os ids que a busca BM25 da API põe no topo para a pergunta, na data. É sinal para o log, não decisão. */
export function bm25Top(prepared: Prepared, limit: number): string[] {
  const { ctx } = internalsOf(prepared);
  return rank(ctx.search, terms(searchTextOf(prepared)))
    .slice(0, limit)
    .map((hit) => refOf(hit.entry));
}

/** A resposta para uma pergunta, no formato de POST /ask, só com o motor de regras. */
export function answerQuestion(question: string, opts: AskOptions): Answer {
  return prepare(question, opts).rule;
}
