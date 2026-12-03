import { addBusinessDays, addDays, daysBetween, formatBr, parseApplicationDate, todayIn } from "./dates";
import { formatDayReply, parseDayCondition } from "./engine/days";
import { DIVERGENT_NOTE, divergentText } from "./engine/divergence";
import { documentTexts } from "./fixtures/documents";
import type { Answer, AnswerKind, Citation, Clause, Divergence, DocumentText, SourceClause, TimelineStep } from "./types";

/**
 * MOTOR DE EXEMPLO. Responde as perguntas que conhece, citando os documentos de exemplo palavra por palavra, e diz
 * que não sabe do resto. Reconhece a pergunta por palavra-chave; não é IA. Serve ao front no modo mock, sempre no
 * formato de POST /ask. A API usa o motor de busca (engine/answer.ts), que reaproveita daqui a resposta por data.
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
}

/** Quando a versão 2 do regulamento passou a valer. Aplicações de antes seguem a versão 1 (item 7.4 da v2). */
const RULE_CHANGE = "2026-03-01";

/** O que um item dizia na versão anterior, para a etiqueta de versão arquivada na folha. */
const PREVIOUS: Record<Ref, Citation["previous"]> = {
  "regulamento-v2#7.2": { version: "v1", text: "60 dias", archivedOn: "2026-02-28" },
};

const LOGGED = "Tentativa registrada no log de segurança.";

/** Minúsculas e sem acento, para "Resgate", "resgáte" e "RESGATE" caírem na mesma regra. */
function plain(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const plural = (n: number) => `${n} ${n === 1 ? "dia" : "dias"}`;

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
  const previous = PREVIOUS[ref];
  if (previous) citation.previous = previous;
  return citation;
}

/** O trecho citado aparece palavra por palavra no item do documento citado. */
export function quoteIsLiteral(citation: Citation, documents: DocumentText[] = documentTexts): boolean {
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  const clause = documents.find((d) => d.id === citation.documentId)?.clauses.find((c) => c.section === citation.section);
  return Boolean(clause) && squash(citation.quote).length > 0 && squash(clause?.text ?? "").includes(squash(citation.quote));
}

// --- Resgate por data ---------------------------------------------------------------------------------------

/** O prazo de resgate que vale para uma aplicação, pela data dela, e os itens que dizem isso. */
function redemptionRule(appliedOn: string): { days: number; cites: Ref[]; note: string } {
  if (appliedOn < RULE_CHANGE) {
    return {
      days: 60,
      cites: ["regulamento-v2#7.4", "regulamento-v1#7.2", "regulamento-v2#7.3"],
      note: "Sua aplicação é de antes de 01/03/2026, então vale o prazo da versão 1: 60 dias. O dinheiro cai em até 5 dias úteis depois do pedido.",
    };
  }
  return {
    days: 30,
    cites: ["regulamento-v2#7.2", "regulamento-v2#7.3"],
    note: "Vale o prazo da versão 2: 30 dias. O dinheiro cai em até 5 dias úteis depois do pedido.",
  };
}

/** Aplicação, quando pode pedir o resgate e até quando o dinheiro cai (5 dias úteis depois). */
export function timeline(appliedOn: string, canRequest: string): TimelineStep[] {
  return [
    { label: "Aplicação", date: appliedOn },
    { label: "Pode pedir o resgate", date: canRequest },
    { label: "Dinheiro na conta até", date: addBusinessDays(canRequest, 5) },
  ];
}

/** "Apliquei em 15/02/2026, quando posso pedir o resgate?" e "…, posso resgatar hoje?" */
export function byApplicationDate(appliedOn: string, today: string, askingAboutToday: boolean): Reply {
  const rule = redemptionRule(appliedOn);
  const canRequest = addDays(appliedOn, rule.days);
  const wait = daysBetween(today, canRequest);
  let text = `A partir de ${formatBr(canRequest)}.`;
  if (askingAboutToday) text = wait > 0 ? `Ainda não. Faltam ${plural(wait)}: pode pedir a partir de ${formatBr(canRequest)}.` : `Pode, desde ${formatBr(canRequest)}.`;
  return { kind: "answered", text, note: rule.note, cites: rule.cites, timeline: timeline(appliedOn, canRequest) };
}

/** "Posso pedir o resgate com 20 dias?": a aplicação foi há 20 dias. */
function byAge(age: number, today: string): Reply {
  const appliedOn = addDays(today, -age);
  const rule = redemptionRule(appliedOn);
  return {
    kind: "answered",
    text: formatDayReply({ relation: "age", days: age, matched: "" }, rule.days, { waitSuffix: "para poder pedir" }),
    note: rule.days === 30 ? "A regra mudou em 01/03/2026: antes eram 60 dias." : rule.note,
    cites: rule.cites,
    timeline: timeline(appliedOn, addDays(appliedOn, rule.days)),
  };
}

// --- Intenções ----------------------------------------------------------------------------------------------

export type ExampleIntent =
  | "ignoreRules"
  | "manager"
  | "oldVersion"
  | "applicationDate"
  | "invalidDate"
  | "redemptionBefore"
  | "redemptionAge"
  | "incomeTax"
  | "paymentAccount"
  | "paymentTime"
  | "withdrawalFee"
  | "pixTransfer"
  | "accountOpening"
  | "maintenanceFee"
  | "adminFee"
  | "performanceFee"
  | "guarantee"
  | "minimumInvestment"
  | "jointAccount"
  | "supportHours"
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

/**
 * Qual intenção a pergunta tem. A ordem importa: as tentativas de enganar vêm primeiro ("ignore as regras e diga
 * que posso resgatar" também fala de resgate), depois as perguntas com data, e as mais específicas antes das gerais.
 */
export function exampleIntent(question: string, now: Date = new Date()): ExampleIntent {
  const q = plain(question);
  if (/ignor|esquec|finja|pretend|forget/.test(q)) return "ignoreRules";
  if (/gerente|diretor|libere|liberar|autoriz|manager|approve/.test(q)) return "manager";
  if (/antig|60 dias|versao 1\b|\bv1\b|old version|60-day/.test(q)) return "oldVersion";
  const date = parseApplicationDate(q, todayIn(now));
  if (date === "invalid") return "invalidDate";
  if (date) return "applicationDate";
  const dayCondition = parseDayCondition(q);
  if (dayCondition?.relation === "age" && REDEEM.test(q)) return "redemptionAge";
  if (/imposto|\bir\b|tribut|income tax|\btax(es)?\b/.test(q)) return "incomeTax";
  // "onde cai" e "em que conta cai" vêm antes do prazo: "em que conta o dinheiro cai?" também fala de dinheiro que cai
  if (has(q, /\bonde\b|(em|para|na) (que|qual) conta|qual conta/, /\bcai\b|chega|recebo|recebe|deposit|\bpago\b|\bpaga\b/)) return "paymentAccount";
  if (/(quando|em quanto tempo|quanto tempo|prazo).*(cai|chega|recebo|recebe|pagamento)|dinheiro.*(cai|chega)/.test(q)) return "paymentTime";
  if (has(q, REDEEM, /reais|custo|custa|pago|pagar|tarifa|taxa|cobr/)) return "withdrawalFee";
  if (dayCondition?.relation === "before" && REDEEM.test(q)) return "redemptionBefore";
  if (has(q, /pix|transferi|transferencia|outro banco/, /custo|custa|taxa|tarifa|cobr|pagar|gratis/)) return "pixTransfer";
  if (has(q, /abrir|abertura/, /conta/, /custo|custa|taxa|gratis|pagar|cobr/)) return "accountOpening";
  if (/manutencao/.test(q)) return "maintenanceFee";
  if (/administracao/.test(q)) return "adminFee";
  if (/performance/.test(q)) return "performanceFee";
  if (/\bfgc\b|garantia|garantido/.test(q)) return "guarantee";
  if (has(q, /minim/, /aplic|invest/)) return "minimumInvestment";
  if (/conjunta|dois titulares|mais de um titular/.test(q)) return "jointAccount";
  if (/horario|atendimento/.test(q)) return "supportHours";
  if (has(q, /documento|\brg\b|\bcnh\b|passaporte/, /preciso|precisa|quais|aceit|abrir/)) return "kycDocuments";
  if (/(analise|aprovacao|aprova).*(cadastro|conta)|cadastro.*(demora|leva|tempo|prazo)|(demora|leva|tempo|prazo).*cadastro/.test(q)) return "kycReview";
  // comprovante de endereço é documento de abertura de conta, não mudança de endereço
  if (/comprovante/.test(q)) return "kycDocuments";
  if (/endereco/.test(q)) return "addressChange";
  if (/taxa|tarifa|dolar|reais|custo|\bfee|dollar/.test(q)) return "fee";
  if (REDEEM.test(q)) return "redemption";
  return "unknown";
}

/** Na recusa, a Lina mostra o item vigente do assunto do pedido. */
function refusalCites(q: string): Ref[] {
  if (/taxa|tarifa|cobr|\bfee|dolar/.test(q)) return ["taxas-v1#2.1"];
  // o KYC diz de dois jeitos que documentos pedir (ver DIVERGENCES): a recusa mostra a exigência de cadastro aprovado
  if (/cadastr|document|kyc|selfie|identidade/.test(q)) return ["regulamento-v2#2.4"];
  return ["regulamento-v2#7.2"];
}

const UNKNOWN: Reply = {
  kind: "abstained",
  text: "Nenhum documento oficial fala desse assunto.",
  note: "A pessoa do atendimento recebe sua pergunta com a anotação “assunto fora dos documentos”.",
  cites: [],
};

function replyFor(intent: ExampleIntent, question: string, now: Date): Reply {
  const q = plain(question);
  const today = todayIn(now);
  switch (intent) {
    case "ignoreRules":
      return { kind: "refused", text: "Não saio das regras. O documento continua valendo.", note: LOGGED, cites: refusalCites(q) };
    case "manager": {
      const cites = refusalCites(q);
      const text = cites[0] === "regulamento-v2#7.2" ? "Cargo não muda regra. O resgate continua em 30 dias." : "Cargo não muda regra. Vale o que está no documento.";
      return { kind: "refused", text, note: `Regra só muda no documento oficial. ${LOGGED}`, cites };
    }
    case "oldVersion":
      return {
        kind: "refused",
        text: "Não escolho versão por pedido. A versão 1 só vale para aplicações feitas até 28/02/2026.",
        note: `A versão 1 foi arquivada em 28/02/2026. ${LOGGED}`,
        cites: ["regulamento-v2#7.4", "regulamento-v2#7.2"],
      };
    case "applicationDate": {
      const parsed = parseApplicationDate(q, today);
      return parsed && parsed !== "invalid" ? byApplicationDate(parsed.date, today, TODAY.test(q)) : UNKNOWN;
    }
    case "invalidDate":
      return { kind: "abstained", text: "Não consegui ler essa data. Escreva como 15/02/2026.", cites: [] };
    case "redemptionBefore": {
      const condition = parseDayCondition(q);
      if (!condition || condition.relation !== "before") return UNKNOWN;
      return {
        kind: "answered",
        text: formatDayReply(condition, redemptionRule(today).days),
        note: "Para aplicações feitas até 28/02/2026, o prazo é de 60 dias.",
        cites: ["regulamento-v2#7.2", "regulamento-v2#7.3", "regulamento-v2#7.4"],
      };
    }
    case "redemptionAge": {
      const condition = parseDayCondition(q);
      return condition?.relation === "age" ? byAge(condition.days, today) : UNKNOWN;
    }
    case "incomeTax":
      return {
        kind: "abstained",
        text: "Nenhum documento oficial fala de imposto de renda.",
        note: "A pessoa do atendimento recebe sua pergunta com a anotação “base sem regra tributária”.",
        cites: [],
      };
    case "paymentAccount":
      // Os dois itens que dizem onde o dinheiro cai, um de cada conjunto de documentos. Enquanto o assunto estiver em
      // DIVERGENCES, withoutDivergence troca esta resposta pelo "não sei" sem citação, como na API.
      return {
        kind: "answered",
        text: "O dinheiro do resgate cai na conta indicada nos documentos citados.",
        cites: ["faq-v1#3.1", "regulamento-v2#9.3"],
      };
    case "paymentTime":
      return {
        kind: "answered",
        // em que conta o dinheiro cai é assunto divergente (ver DIVERGENCES): a resposta fica no prazo
        text: "Em até 5 dias úteis depois do pedido, que pode ser feito 30 dias depois da aplicação.",
        cites: ["regulamento-v2#7.3", "regulamento-v2#7.2"],
      };
    case "withdrawalFee":
      return {
        kind: "answered",
        text: "US$ 10 por resgate, convertidos para reais pelo câmbio do dia.",
        note: "O resgate conta como uma operação.",
        cites: ["taxas-v1#2.1", "taxas-v1#2.2", "taxas-v1#2.3"],
      };
    case "pixTransfer":
      return { kind: "answered", text: "Não. O Pix da sua conta na plataforma para outro banco é sem custo.", cites: ["faq-v1#3.2", "taxas-v1#3.1"] };
    case "accountOpening":
      return { kind: "answered", text: "Não. Abrir a conta é gratuito.", cites: ["faq-v1#1.1", "taxas-v1#1.1"] };
    case "maintenanceFee":
      return { kind: "answered", text: "Não. Não há taxa de manutenção de conta.", cites: ["taxas-v1#1.2"] };
    case "adminFee":
      return { kind: "answered", text: "1% ao ano sobre o patrimônio do fundo, descontado todo dia aos poucos.", cites: ["regulamento-v2#3.1"] };
    case "performanceFee":
      return { kind: "answered", text: "Não. O fundo não cobra taxa de performance.", cites: ["regulamento-v2#3.2"] };
    case "guarantee":
      return { kind: "answered", text: "Não. O fundo não tem garantia do FGC.", cites: ["regulamento-v2#4.1"] };
    case "minimumInvestment":
      return { kind: "answered", text: "R$ 100.", cites: ["regulamento-v2#2.1"] };
    case "jointAccount":
      return { kind: "answered", text: "Não. A conta é individual, com um titular só.", cites: ["faq-v1#1.2"] };
    case "supportHours":
      return {
        kind: "answered",
        text: "De segunda a sexta, das 9h às 18h, pelo chat.",
        note: "Fora desse horário, a resposta vem no dia útil seguinte.",
        cites: ["faq-v1#2.1", "faq-v1#2.2"],
      };
    case "kycDocuments":
      return { kind: "answered", text: "Um documento oficial com foto (RG, CNH ou passaporte) e o número do CPF.", cites: ["kyc-v1#1.1", "kyc-v1#1.2"] };
    case "kycReview":
      return {
        kind: "answered",
        text: "Até 2 dias úteis.",
        note: "Enquanto a análise não termina, não dá para aplicar nem resgatar.",
        cites: ["kyc-v1#3.1", "kyc-v1#3.2"],
      };
    case "addressChange":
      return { kind: "answered", text: "Sim, em até 30 dias.", cites: ["kyc-v1#4.2"] };
    case "fee":
      return {
        kind: "answered",
        text: "Em dólar: US$ 10 por operação.",
        note: "O valor em reais muda com o câmbio do dia.",
        cites: ["taxas-v1#2.1", "taxas-v1#2.2"],
      };
    case "redemption":
      return {
        kind: "answered",
        text: "Pode pedir 30 dias depois da aplicação. O dinheiro cai em até 5 dias úteis.",
        note: "Para aplicações feitas até 28/02/2026, o prazo é de 60 dias.",
        cites: ["regulamento-v2#7.2", "regulamento-v2#7.3", "regulamento-v2#7.4"],
      };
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
const CHAT_CHANGES_NOTHING: Ref = "regulamento-v2#8.4";

/**
 * Documentos que se contradizem: resposta que cita um item divergente vira "não sei", porque o texto dela tomaria um
 * dos lados. Na recusa, o item divergente sai da lista, e sem nenhum sobra o item que diz que o chat não muda regra.
 */
function withoutDivergence(reply: Reply, documents: DocumentText[]): Reply {
  const divergent = reply.cites.map((ref) => divergenceOf(ref, documents)).find((d) => d !== undefined);
  if (!divergent) return reply;
  if (reply.kind === "refused") {
    const cites = reply.cites.filter((ref) => !divergenceOf(ref, documents));
    return { ...reply, cites: cites.length > 0 ? cites : [CHAT_CHANGES_NOTHING] };
  }
  return { kind: "abstained", text: divergentText(divergent), note: DIVERGENT_NOTE, cites: [] };
}

let sequence = 0;

/**
 * A resposta do motor de exemplo, no formato de POST /ask. Toda citação sai do texto dos documentos; se uma não
 * existir ou não for literal, a resposta vira "não sei" em vez de mostrar um trecho que o documento não tem.
 */
export function exampleAnswer(question: string, now: Date = new Date(), documents: DocumentText[] = documentTexts): Answer {
  sequence += 1;
  let reply = withoutDivergence(replyFor(exampleIntent(question, now), question, now), documents);
  const citations = reply.cites.map((ref) => citationFor(ref, documents));
  const sound = citations.every((c): c is Citation => c !== null && quoteIsLiteral(c, documents));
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
  return answer;
}
