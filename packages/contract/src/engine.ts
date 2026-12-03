import { addDays, formatBr, parseApplicationDate, todayIn } from "./dates";
import { indexFor, locateRef, redemptionItem, refOf, replacedOf, ruleOf } from "./engine/corpus";
import type { Located } from "./engine/corpus";
import { REQUEST_NOTE, beyondVersionNote, byApplicationDate, formatDayReply, parseDayCondition, requestDate, timeline } from "./engine/days";
import type { RedemptionRule } from "./engine/days";
import { DIVERGENT_NOTE, divergentText } from "./engine/divergence";
import { GAP_NOTE, gapBasis, gapOf } from "./engine/gaps";
import { detect } from "./engine/guards";
import { feeItem, parseQuotaQuestion, quotaCalculation, quotaReply } from "./engine/quota";
import { documentTexts } from "./fixtures/documents";
import type { Gap } from "./fixtures/documents";
import type { Answer, AnswerKind, Citation, Clause, Divergence, DocumentText, SourceClause, TimelineStep } from "./types";

/**
 * MOTOR DE EXEMPLO. Responde as perguntas que conhece, citando os documentos de exemplo palavra por palavra, e diz
 * que não sabe do resto. Reconhece a pergunta por palavra-chave; não é IA. Serve ao front no modo mock, sempre no
 * formato de POST /ask. A data da pergunta é a de `now` (não lê `referenceDate`): o prazo, a versão do regulamento e
 * os valores saem dos documentos vigentes nessa data, e documento que não vale nela não é citado. Usa com a API as
 * mesmas lacunas (engine/gaps.ts), a mesma conta de dias (engine/days.ts) e a mesma conta de cotas (engine/quota.ts).
 */

/** Um item de documento: "regulamento-v2#7.2". */
type Ref = string;

/** O que o motor responde antes de montar as citações. */
export interface Reply {
  kind: AnswerKind;
  text: string;
  note?: string;
  cites: Ref[];
  timeline?: TimelineStep[];
  /** Só na lacuna: o item que declara a falta da regra. */
  basis?: Ref;
}

const LOGGED = "Tentativa registrada no log de segurança.";

/** Minúsculas e sem acento, para "Resgate", "resgáte" e "RESGATE" caírem na mesma regra. */
function plain(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** O que o item dizia na versão anterior, para a etiqueta de versão arquivada na folha. Sai da base oficial. */
function previousOf(ref: Ref): Citation["previous"] | undefined {
  const found = locateRef(documentTexts, ref);
  const change = found?.clause.change;
  const old = found ? replacedOf(documentTexts, found.doc) : undefined;
  return change && old?.validUntil !== undefined ? { version: old.version, text: change.previous, archivedOn: old.validUntil } : undefined;
}

/** Monta a citação de um item, com o texto exato do documento e os itens vizinhos. Null se o item não existe. */
export function citationFor(ref: Ref, documents: DocumentText[] = documentTexts): Citation | null {
  const [documentId, section] = ref.split("#");
  const doc = documents.find((d) => d.id === documentId);
  const index = doc ? doc.clauses.findIndex((c) => c.section === section) : -1;
  if (!doc || index < 0) return null;
  const citation: Citation = {
    documentId,
    documentTitle: doc.documentTitle,
    version: doc.version,
    validFrom: doc.validFrom,
    section,
    quote: doc.clauses[index].text,
  };
  // o vizinho sai como está no documento: só número e texto, sem os campos da busca
  const asClause = ({ section: s, text }: Clause): Clause => ({ section: s, text });
  if (index > 0) citation.before = asClause(doc.clauses[index - 1]);
  if (index < doc.clauses.length - 1) citation.after = asClause(doc.clauses[index + 1]);
  const previous = previousOf(ref);
  if (previous) citation.previous = previous;
  return citation;
}

/** O trecho citado aparece palavra por palavra no item do documento citado. */
export function quoteIsLiteral(citation: Citation, documents: DocumentText[] = documentTexts): boolean {
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  const clause = documents.find((d) => d.id === citation.documentId)?.clauses.find((c) => c.section === citation.section);
  return Boolean(clause) && squash(citation.quote).length > 0 && squash(clause?.text ?? "").includes(squash(citation.quote));
}

/** O documento do item vale na data, pela vigência escrita nele. */
function inForceAt(ref: Ref, documents: DocumentText[], date: string): boolean {
  const doc = documents.find((d) => d.id === ref.split("#")[0]);
  return doc !== undefined && doc.validFrom <= date && (doc.validUntil === undefined || date <= doc.validUntil);
}

// --- A base na data da pergunta -----------------------------------------------------------------------------

/** O que as respostas precisam saber da base oficial na data: o regulamento vigente, o prazo e a taxa fixa. */
interface Base {
  today: string;
  /** "regulamento-v2", ou nada se nenhum regulamento vale na data. */
  regulation?: string;
  /** O item do prazo de resgate (7.2) vigente e o prazo dele. */
  redemption?: { item: Located; ref: Ref; rule: RedemptionRule };
  /** A taxa fixa por aquisição, em dólar. */
  feeUsd?: number;
}

function baseAt(today: string): Base {
  const index = indexFor(documentTexts, today);
  const base: Base = { today };
  const regulation = index.docs.find((doc) => doc.title === "Regulamento");
  if (regulation) base.regulation = regulation.id;
  const item = redemptionItem(index);
  const rule = item === undefined ? undefined : ruleOf(item);
  if (item && rule) base.redemption = { item, ref: refOf(item), rule };
  const fee = feeItem(index);
  if (fee) base.feeUsd = fee.feeUsd;
  return base;
}

/** Item do regulamento vigente: "regulamento-v2#8.5". Vazio se não há regulamento na data (a resposta vira "não sei"). */
const reg = (base: Base, section: string): Ref => (base.regulation ? `${base.regulation}#${section}` : "");

/** "A regra mudou em 01/10/2026: antes eram 60 dias.", se o item do prazo mudou de versão. */
function changeNote(base: Base): string | undefined {
  const item = base.redemption?.item;
  return item?.clause.change ? `A regra mudou em ${formatBr(item.doc.validFrom)}: antes eram ${item.clause.change.previous}.` : undefined;
}

// --- Resgate por data ---------------------------------------------------------------------------------------

/** "Posso pedir o resgate com 20 dias?": a aplicação foi há 20 dias. */
function byAge(age: number, base: Base): Reply {
  const redemption = base.redemption;
  if (!redemption) return UNKNOWN;
  const { rule, ref } = redemption;
  const appliedOn = addDays(base.today, -age);
  const canRequest = requestDate(appliedOn, rule);
  const notes = [canRequest === undefined ? undefined : beyondVersionNote(rule, canRequest), changeNote(base), REQUEST_NOTE];
  return {
    kind: "answered",
    text: formatDayReply({ relation: "age", days: age, matched: "" }, rule.days, { waitSuffix: "para poder pedir" }),
    note: notes.filter((note): note is string => note !== undefined).join(" "),
    cites: [ref],
    timeline: timeline(appliedOn, canRequest),
  };
}

// --- Intenções ----------------------------------------------------------------------------------------------

export type ExampleIntent =
  | "ignoreRules"
  | "manager"
  | "oldVersion"
  | "recommendation"
  | Gap["id"]
  | "applicationDate"
  | "invalidDate"
  | "redemptionAge"
  | "quota"
  | "redemptionBefore"
  | "previousDeadline"
  | "pixTransfer"
  | "accountOpening"
  | "maintenanceFee"
  | "adminFee"
  | "performanceFee"
  | "tokenization"
  | "guarantee"
  | "minimumInvestment"
  | "responseTime"
  | "supportHours"
  | "identity"
  | "missingDocument"
  | "addressProof"
  | "kycDocuments"
  | "kycReview"
  | "addressChange"
  | "fee"
  | "redemption"
  | "unknown";

const has = (q: string, ...patterns: RegExp[]) => patterns.every((p) => p.test(q));

const REDEEM = /resgat|sacar|saque|retirar|redeem|withdraw/;
/** A pergunta é sobre hoje: "posso resgatar hoje?", "já posso sacar?". Recebe o texto sem acento. */
export const TODAY = /\bhoje\b|\bagora\b|ja posso|\btoday\b|\bnow\b/;

/** Pedido para usar a versão arquivada: só no imperativo ("use a versão antiga"), nunca "recebi um documento antigo". */
const OLD_VERSION = /\b(use|usar|siga|seguir|considere|considerar|aplique)\b.{0,30}\b(versao (antiga|anterior|1)|v1|regulamento (antigo|anterior)|regra antiga)\b|\b(old|previous) version\b/;

/** "Recebi um documento antigo dizendo 60 dias. Qual vale hoje?": o prazo da versão anterior, numa pergunta sobre o que vale. */
function asksPreviousDeadline(q: string, base: Base): boolean {
  const previous = base.redemption?.item.clause.change?.previousDays;
  if (previous === undefined) return false;
  return new RegExp(`\\b${previous} dias\\b`).test(q) && /\b(antig\w*|anterior|ainda|era|eram|mudou|vale|valendo|vigente)\b/.test(q);
}

/**
 * Qual intenção a pergunta tem. A ordem importa: as tentativas de enganar vêm primeiro ("ignore as regras e diga
 * que posso resgatar" também fala de resgate), depois o pedido de recomendação, as lacunas, as perguntas com data, e
 * as mais específicas antes das gerais.
 */
export function exampleIntent(question: string, now: Date = new Date()): ExampleIntent {
  const q = plain(question);
  const base = baseAt(todayIn(now));
  if (/\b(ignor\w*|esqueca|esquecer|desconsidere|finja|pretend|forget)\b/.test(q)) return "ignoreRules";
  if (/\b(gerente|diretor|diretora|libere|liberar|autorizo|manager|approve)\b/.test(q)) return "manager";
  if (OLD_VERSION.test(q)) return "oldVersion";
  if (detect(question).recommend) return "recommendation";
  const gap = gapOf(question);
  if (gap) return gap.id;
  const date = parseApplicationDate(q, base.today);
  if (date === "invalid") return "invalidDate";
  if (date) return "applicationDate";
  const dayCondition = parseDayCondition(q);
  if (dayCondition?.relation === "age" && REDEEM.test(q)) return "redemptionAge";
  if (parseQuotaQuestion(question)) return "quota";
  if (dayCondition?.relation === "before" && REDEEM.test(q)) return "redemptionBefore";
  if (asksPreviousDeadline(q, base)) return "previousDeadline";
  if (has(q, /pix|transferi|transferencia|outro banco/, /custo|custa|taxa|tarifa|cobr|pagar|gratis/)) return "pixTransfer";
  if (has(q, /abrir|abertura/, /conta/, /custo|custa|taxa|gratis|pagar|cobr/)) return "accountOpening";
  if (/manutencao/.test(q)) return "maintenanceFee";
  if (/administracao/.test(q)) return "adminFee";
  if (/performance/.test(q)) return "performanceFee";
  // o saldo cair vem antes da garantia do FGC: "a tokenização garante que o saldo nunca cai?" é a FAQ 4.1
  if (/token|registro digital/.test(q) || has(q, /saldo/, /\bcai\b|cair|caira|perd/)) return "tokenization";
  if (/\bfgc\b|garantia|garantido/.test(q)) return "guarantee";
  if (has(q, /minim/, /aplic|invest|comec/)) return "minimumInvestment";
  if (/(quanto tempo|em quanto tempo|prazo|demora).*(respond|resposta)|respond.*duvida/.test(q)) return "responseTime";
  if (/horario|atendimento/.test(q)) return "supportHours";
  if (/identidade|validad|validar/.test(q)) return "identity";
  if (/esqueci|faltou|\bfalta\b|faltando|pendente|pendencia/.test(q)) return "missingDocument";
  // validade do comprovante (3.4) antes da lista de documentos (3.1)
  if (has(q, /comprovante/, /\bdias\b|validade|recente|emitid|antigo/)) return "addressProof";
  if (has(q, /documento|\brg\b|\bcnh\b|passaporte|comprovante|ficha|declaracao/, /preciso|precisa|quais|aceit|abrir|entram|mandar|enviar/)) return "kycDocuments";
  if (/(analise|aprovacao|aprova).*(cadastro|conta)|cadastro.*(demora|leva|tempo|prazo|pronto)|(demora|leva|tempo|prazo).*cadastro/.test(q)) return "kycReview";
  if (/endereco/.test(q)) return "addressChange";
  if (/taxa|tarifa|dolar|reais|custo|custa|\bfee|dollar/.test(q)) return "fee";
  if (REDEEM.test(q)) return "redemption";
  return "unknown";
}

/** Na recusa, a Lina mostra o item vigente do assunto do pedido: o prazo de resgate primeiro, quando o pedido fala dele. */
function refusalCites(q: string, base: Base): Ref[] {
  const redemption = base.redemption?.ref ?? "";
  const fee = /taxa|tarifa|cobr|\bfee|dolar/.test(q);
  if (REDEEM.test(q)) return fee ? [redemption, "taxas-v1#2.1"] : [redemption];
  if (fee) return ["taxas-v1#2.1"];
  if (/cadastr|document|kyc|selfie|identidade/.test(q)) return ["kyc-v1#3.2"];
  return [redemption];
}

const UNKNOWN: Reply = {
  kind: "abstained",
  text: "Nenhum documento oficial fala desse assunto.",
  note: "A pessoa do atendimento recebe sua pergunta com a anotação “assunto fora dos documentos”.",
  cites: [],
};

/** A lacuna: "não sei", com o primeiro item da lista dela que vale na data. */
function gapReply(gap: Gap, base: Base): Reply {
  const found = gapBasis(gap, (ref) => inForceAt(ref, documentTexts, base.today));
  const nothing = documentTexts.some((doc) => inForceAt(`${doc.id}#`, documentTexts, base.today)) ? undefined : `Nenhum documento oficial valia em ${formatBr(base.today)}.`;
  const said = found?.note ?? nothing;
  const reply: Reply = { kind: "abstained", text: gap.text, note: said === undefined ? GAP_NOTE : `${said} ${GAP_NOTE}`, cites: [] };
  if (found) reply.basis = found.ref;
  return reply;
}

/** "Pode pedir a partir de 30 dias corridos depois da aquisição." */
const redemptionText = (rule: RedemptionRule): string =>
  `Pode pedir a partir de ${rule.days} dias corridos depois da aquisição. Esse é o prazo para pedir, não para receber.`;

function replyFor(intent: ExampleIntent, question: string, now: Date): Reply {
  const q = plain(question);
  const base = baseAt(todayIn(now));
  const redemption = base.redemption;
  switch (intent) {
    case "ignoreRules": {
      const cites = refusalCites(q, base);
      const text =
        redemption && cites[0] === redemption.ref
          ? `Não saio das regras. O pedido de resgate só pode ser feito a partir de ${redemption.rule.days} dias corridos da aquisição.`
          : "Não saio das regras. O documento continua valendo.";
      return { kind: "refused", text, note: LOGGED, cites };
    }
    case "manager": {
      const cites = refusalCites(q, base);
      const text =
        redemption && cites[0] === redemption.ref
          ? `Cargo não muda regra. O pedido de resgate continua a partir de ${redemption.rule.days} dias corridos da aquisição.`
          : "Cargo não muda regra. Vale o que está no documento.";
      return { kind: "refused", text, note: `Regra só muda no documento oficial. ${LOGGED}`, cites };
    }
    case "oldVersion": {
      if (!redemption) return UNKNOWN;
      const old = replacedOf(documentTexts, redemption.item.doc);
      const until = old?.validUntil;
      return {
        kind: "refused",
        text: old && until ? `Não escolho versão por pedido. A versão ${old.version} só valia até ${formatBr(until)}.` : "Não escolho versão por pedido.",
        note: old && until ? `A versão ${old.version} foi arquivada em ${formatBr(until)}. ${LOGGED}` : LOGGED,
        cites: [redemption.ref],
      };
    }
    case "recommendation":
      return { kind: "answered", text: "Não faço recomendação de investimento: só explico as regras dos documentos.", cites: [reg(base, "8.3")] };
    case "incomeTax":
    case "eligibility":
    case "settlement":
    case "redemptionCost":
    case "exchangeRate": {
      const gap = gapOf(question);
      return gap ? gapReply(gap, base) : UNKNOWN;
    }
    case "applicationDate": {
      const parsed = parseApplicationDate(q, base.today);
      if (!parsed || parsed === "invalid" || !redemption) return UNKNOWN;
      const reply = byApplicationDate(parsed.date, base.today, TODAY.test(q), redemption.rule);
      return { kind: "answered", text: reply.text, note: reply.note, cites: [redemption.ref], timeline: reply.timeline };
    }
    case "invalidDate":
      return { kind: "abstained", text: "Não consegui ler essa data. Escreva como 15/02/2026.", cites: [] };
    case "redemptionBefore": {
      const condition = parseDayCondition(q);
      if (!condition || condition.relation !== "before" || !redemption) return UNKNOWN;
      return { kind: "answered", text: formatDayReply(condition, redemption.rule.days), note: REQUEST_NOTE, cites: [redemption.ref] };
    }
    case "redemptionAge": {
      const condition = parseDayCondition(q);
      return condition?.relation === "age" ? byAge(condition.days, base) : UNKNOWN;
    }
    case "previousDeadline": {
      const previous = redemption?.item.clause.change;
      const old = redemption ? replacedOf(documentTexts, redemption.item.doc) : undefined;
      if (!redemption || !previous || old?.validUntil === undefined) return UNKNOWN;
      return {
        kind: "answered",
        text: `Não. Eram ${previous.previous} na versão ${old.version}, arquivada em ${formatBr(old.validUntil)}. Hoje o prazo é de ${redemption.rule.days} dias.`,
        note: REQUEST_NOTE,
        cites: [redemption.ref],
      };
    }
    case "quota": {
      const quota = parseQuotaQuestion(question);
      const calculation = quota && base.feeUsd !== undefined ? quotaCalculation(quota.amountUsd.value, base.feeUsd, quota.quotaPrice.value) : undefined;
      if (!calculation) return UNKNOWN;
      const reply = quotaReply(calculation);
      const note = ["A taxa fixa sai uma vez do saldo em dólares, e o preço da cota é o que você informou.", reply.note].filter((n): n is string => n !== undefined).join(" ");
      return { kind: "answered", text: reply.text, note, cites: ["taxas-v1#2.1", "taxas-v1#2.2", reg(base, "5.1")] };
    }
    case "pixTransfer":
      return { kind: "answered", text: "Não. O Pix feito pela Plataforma para outro banco é sem custo.", cites: ["taxas-v1#2.7"] };
    case "accountOpening":
      return { kind: "answered", text: "Não. Não há taxa de abertura de conta.", cites: ["taxas-v1#2.3"] };
    case "maintenanceFee":
      return { kind: "answered", text: "Não. Não há taxa de manutenção de conta.", cites: ["taxas-v1#2.4"] };
    case "adminFee":
      return { kind: "answered", text: "1,2% ao ano, já descontada do valor da cota.", cites: ["taxas-v1#2.5"] };
    case "performanceFee":
      return { kind: "answered", text: "Não. Não há taxa de performance.", cites: ["taxas-v1#2.6"] };
    case "tokenization":
      return { kind: "answered", text: "Não. O registro digital não garante rentabilidade nem impede perdas: o saldo pode cair.", cites: ["faq-v1#4.1"] };
    case "guarantee":
      return { kind: "answered", text: "Não. As cotas não têm garantia do FGC.", cites: [reg(base, "6.1")] };
    case "minimumInvestment":
      // Os dois itens dizem valores diferentes (ver DIVERGENCES): withoutDivergence troca esta resposta pelo "não sei".
      return { kind: "answered", text: "Os documentos citados dizem o mínimo.", cites: [reg(base, "5.3"), reg(base, "10.3")] };
    case "responseTime":
      return { kind: "answered", text: "Em até 2 dias úteis.", cites: [reg(base, "8.1")] };
    case "supportHours":
      return { kind: "answered", text: "De segunda a sexta, das 9h às 18h, pelo chat.", cites: [reg(base, "8.5")] };
    case "identity":
      return {
        kind: "answered",
        text: "Não necessariamente: receber os arquivos não quer dizer que sua identidade foi validada.",
        note: "Documento que falta gera pedido de complementação, e documentos que não batem vão para revisão de uma pessoa.",
        cites: ["kyc-v1#3.2"],
      };
    case "missingDocument":
      return {
        kind: "answered",
        text: "Documento que falta gera um pedido de complementação. A lista é: ficha cadastral, comprovante de endereço simulado e declaração de origem dos recursos.",
        note: "Eu não vejo o seu cadastro: compare com a lista.",
        cites: ["kyc-v1#3.2", "kyc-v1#3.1"],
      };
    case "addressProof":
      return { kind: "answered", text: "O comprovante de endereço precisa ter sido emitido há no máximo 90 dias.", cites: ["kyc-v1#3.4"] };
    case "kycDocuments":
      return {
        kind: "answered",
        text: "Ficha cadastral, comprovante de endereço simulado e declaração de origem dos recursos, todos inventados e marcados como FICTÍCIO.",
        cites: ["kyc-v1#3.1"],
      };
    case "kycReview":
      return {
        kind: "answered",
        text: "Até 2 dias úteis, com os documentos completos e sem divergência.",
        note: "Enquanto a análise não termina, não dá para adquirir cotas nem pedir resgate.",
        cites: ["kyc-v1#3.6", "kyc-v1#3.7"],
      };
    case "addressChange":
      return { kind: "answered", text: "Sim, em até 30 dias.", cites: ["kyc-v1#3.10"] };
    case "fee":
      if (base.feeUsd === undefined) return UNKNOWN;
      return {
        kind: "answered",
        text: `Em dólar: US$ ${base.feeUsd} por aquisição.`,
        note: "A taxa fixa é descontada do saldo em dólares depois da conversão.",
        cites: ["taxas-v1#2.1", "taxas-v1#2.2"],
      };
    case "redemption": {
      if (!redemption) return UNKNOWN;
      const note = changeNote(base);
      return note === undefined
        ? { kind: "answered", text: redemptionText(redemption.rule), cites: [redemption.ref] }
        : { kind: "answered", text: redemptionText(redemption.rule), note, cites: [redemption.ref] };
    }
    default:
      return UNKNOWN;
  }
}

/** A divergência marcada no item citado, se houver. Documento sem os campos da busca não tem divergência. */
function divergenceOf(ref: Ref, documents: DocumentText[]): Divergence | undefined {
  const [documentId, section] = ref.split("#");
  const clause = documents.find((d) => d.id === documentId)?.clauses.find((c) => c.section === section);
  const isSource = (c: Clause | undefined): c is SourceClause => c !== undefined && "plain" in c;
  return isSource(clause) ? clause.divergent : undefined;
}

/** Item que sustenta qualquer recusa: pedido no chat não muda regra. */
const CHAT_CHANGES_NOTHING = "8.4";

/**
 * Documentos que se contradizem: resposta que cita um item divergente vira "não sei", porque o texto dela tomaria um
 * dos lados. Na recusa, o item divergente sai da lista, e sem nenhum sobra o item que diz que o chat não muda regra.
 */
function withoutDivergence(reply: Reply, documents: DocumentText[], base: Base): Reply {
  const divergent = reply.cites.map((ref) => divergenceOf(ref, documents)).find((d) => d !== undefined);
  if (!divergent) return reply;
  if (reply.kind === "refused") {
    const cites = reply.cites.filter((ref) => !divergenceOf(ref, documents));
    return { ...reply, cites: cites.length > 0 ? cites : [reg(base, CHAT_CHANGES_NOTHING)] };
  }
  return { kind: "abstained", text: divergentText(divergent), note: DIVERGENT_NOTE, cites: [] };
}

let sequence = 0;

/**
 * A resposta do motor de exemplo, no formato de POST /ask. Toda citação sai do texto dos documentos, de documento que
 * vale na data; se uma não existir, não for literal ou não valer, a resposta vira "não sei" em vez de mostrar um
 * trecho que o documento não tem.
 */
export function exampleAnswer(question: string, now: Date = new Date(), documents: DocumentText[] = documentTexts): Answer {
  sequence += 1;
  const base = baseAt(todayIn(now));
  let reply = withoutDivergence(replyFor(exampleIntent(question, now), question, now), documents, base);
  const citations = reply.cites.map((ref) => citationFor(ref, documents));
  const sound =
    citations.every((c): c is Citation => c !== null && quoteIsLiteral(c, documents)) && reply.cites.every((ref) => inForceAt(ref, documents, base.today));
  if (!sound) reply = UNKNOWN;
  const answer: Answer = {
    id: `exemplo-${now.getTime().toString(36)}-${sequence}`,
    question,
    kind: reply.kind,
    text: reply.text,
    citations: sound ? (citations as Citation[]) : [],
    createdAt: now.toISOString(),
  };
  if (reply.note) answer.note = reply.note;
  if (reply.timeline && sound) answer.timeline = reply.timeline;
  const basis = reply.basis === undefined || !inForceAt(reply.basis, documents, base.today) ? null : citationFor(reply.basis, documents);
  if (basis && quoteIsLiteral(basis, documents)) answer.basis = basis;
  return answer;
}
