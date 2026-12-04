import { addDays, daysBetween, formatBr } from "../dates";
import type { TimelineStep } from "../types";
import { normalize } from "./text";

/**
 * CONTA DE DIAS PARA RESGATE. Funções puras compartilhadas entre o motor da API e o motor de exemplo: distinguem
 * perguntas sobre pedir antes do prazo ("antes de 30 dias", "menos de 30 dias") da idade da aplicação ("com 20 dias",
 * "30 dias depois"), e fazem a conta pela data da aplicação. O prazo vem sempre do item vigente na data da pergunta
 * (`RedemptionRule`, lido dos documentos): não há regra de transição pela data da aplicação.
 */

export type DayRelation = "before" | "age";

export interface DayCondition {
  relation: DayRelation;
  days: number;
  /** Trecho normalizado que expressa a comparação de dias na pergunta. */
  matched: string;
}

const BEFORE_PATTERN =
  /\b(?:(?:com|em)\s+)?(?:antes\s+d(?:os?|e(?:\s+(?:completar|fazer|dar|atingir))?)|menos\s+de|abaixo\s+de|before|less\s+than|fewer\s+than|under)\s+(\d{1,5})\s*-?\s*(?:dias?|days?)\b/;

const AGE_PATTERN =
  /\b(?:com|ha|depois\s+de|apos|after|with)\s+(\d{1,5})\s*-?\s*(?:dias?|days?)\b|\b(\d{1,5})\s*-?\s*(?:dias?|days?)\s+(?:atras|depois|ago|after|later)\b/;

const BARE_DAYS_PATTERN = /\b(\d{1,5})\s*-?\s*(?:dias?|days?)\b/;

/**
 * Extrai a comparação de dias da pergunta. Com `bareAge`, qualquer "N dias" fora de expressão de antecedência conta
 * como idade/prazo citado (usado no motor da API quando a busca já escolheu um item com `minDays`).
 */
export function parseDayCondition(question: string, opts: { bareAge?: boolean } = {}): DayCondition | undefined {
  const normalized = normalize(question);
  const before = BEFORE_PATTERN.exec(normalized);
  if (before && before[1] !== undefined) {
    return { relation: "before", days: Number.parseInt(before[1], 10), matched: before[0] };
  }
  const age = AGE_PATTERN.exec(normalized);
  const ageDigits = age?.[1] ?? age?.[2];
  if (age && ageDigits !== undefined) {
    return { relation: "age", days: Number.parseInt(ageDigits, 10), matched: age[0] };
  }
  if (opts.bareAge) {
    const bare = BARE_DAYS_PATTERN.exec(normalized);
    if (bare && bare[1] !== undefined) {
      return { relation: "age", days: Number.parseInt(bare[1], 10), matched: bare[0] };
    }
  }
  return undefined;
}

/**
 * Em perguntas como "Can I redeem in less than 30 days?", palavras do comparador não constam nos documentos e
 * derrubariam a cobertura da busca. Substitui o comparador por "N dias" apenas para tokenização da busca.
 */
export function daySearchQuestion(question: string): string {
  const normalized = normalize(question);
  const condition = parseDayCondition(normalized);
  if (!condition || condition.relation !== "before") return question;
  return normalized.replace(condition.matched, `${condition.days} dias`);
}

/** Monta a resposta de prazo para os dois motores a partir da condição extraída e do prazo mínimo vigente. */
export function formatDayReply(
  condition: DayCondition,
  minDays: number,
  opts: { waitSuffix?: string } = {},
): string {
  if (condition.relation === "before") {
    if (condition.days <= minDays) {
      return `Não. O pedido de resgate só pode ser feito a partir de ${minDays} dias corridos da aquisição.`;
    }
    return `Sim. Já pode pedir o resgate a partir de ${minDays} dias corridos da aquisição.`;
  }
  if (condition.days < minDays) {
    const left = minDays - condition.days;
    const unit = left === 1 ? "dia" : "dias";
    const verb = left === 1 ? "Falta" : "Faltam";
    const suffix = opts.waitSuffix ?? "para poder pedir o resgate";
    return `Ainda não. ${verb} ${left} ${unit} ${suffix}.`;
  }
  return `Sim. Com ${condition.days} dias já pode pedir: o prazo é de ${minDays} dias.`;
}

/** O prazo de resgate que vale numa data: o prazo mínimo do item vigente e a vigência da versão dele. */
export interface RedemptionRule {
  /** Prazo mínimo em dias corridos da aquisição. */
  days: number;
  /** "v2" */
  version: string;
  /** AAAA-MM-DD */
  validFrom: string;
  /** AAAA-MM-DD, só na versão que já tem fim. */
  validUntil?: string;
}

/** Nota de toda conta de prazo: o 7.2 fala de pedir, não de receber, e a conta parte da aplicação. */
export const REQUEST_NOTE = "Esse é o prazo para pedir o resgate, não para receber o dinheiro. Conto os dias a partir da aplicação, que é a aquisição das cotas.";

/** A aquisição e, quando a data é da versão que respondeu, o dia em que já pode pedir o resgate. */
export function timeline(appliedOn: string, canRequest?: string): TimelineStep[] {
  const steps: TimelineStep[] = [{ label: "Aquisição", date: appliedOn }];
  if (canRequest !== undefined) steps.push({ label: "Pode pedir o resgate", date: canRequest });
  return steps;
}

/**
 * A data em que já pode pedir, se ela é da vigência da versão que respondeu. Antes de a versão valer, a data seria de
 * outra versão (e de outro prazo): a resposta não a mostra.
 */
export function requestDate(appliedOn: string, rule: RedemptionRule): string | undefined {
  const canRequest = addDays(appliedOn, rule.days);
  return canRequest < rule.validFrom ? undefined : canRequest;
}

/**
 * A data cai depois do fim da versão que respondeu: a nota diz qual versão contou, sem anunciar mudança nem citar
 * versão que ainda não vale.
 */
export function beyondVersionNote(rule: RedemptionRule, canRequest: string): string | undefined {
  if (rule.validUntil === undefined || canRequest <= rule.validUntil) return undefined;
  return `Pela versão vigente na data da pergunta (${rule.version}), o prazo é de ${rule.days} dias corridos da aquisição; essa data cai depois de ${formatBr(rule.validUntil)}, quando a versão vigente pode ser outra.`;
}

const plural = (n: number): string => `${n} ${n === 1 ? "dia" : "dias"}`;

/** A resposta de prazo pela data da aplicação, sem as citações. */
export interface DateReply {
  verdict: "yes" | "not_yet";
  text: string;
  note: string;
  timeline: TimelineStep[];
}

/**
 * "Apliquei em 15/11/2026, quando posso pedir o resgate?" e "…, posso resgatar hoje?". `date` é a data da pergunta,
 * e `when` diz qual é ("hoje" ou "em 15/09/2026"). Quando a aplicação mais o prazo cai antes de a versão valer, a
 * resposta não dá data: já passou do prazo da versão vigente.
 */
export function byApplicationDate(appliedOn: string, date: string, askingAboutToday: boolean, rule: RedemptionRule, when = "hoje"): DateReply {
  const canRequest = requestDate(appliedOn, rule);
  if (canRequest === undefined) {
    return {
      verdict: "yes",
      text: `Já pode pedir: pela versão vigente ${when}, o prazo é de ${rule.days} dias corridos da aquisição, e a sua já passou disso.`,
      note: REQUEST_NOTE,
      timeline: timeline(appliedOn),
    };
  }
  const wait = daysBetween(date, canRequest);
  let text = `A partir de ${formatBr(canRequest)}.`;
  if (askingAboutToday) text = wait > 0 ? `Ainda não. Faltam ${plural(wait)}: pode pedir a partir de ${formatBr(canRequest)}.` : `Pode, desde ${formatBr(canRequest)}.`;
  const beyond = beyondVersionNote(rule, canRequest);
  return {
    verdict: wait > 0 ? "not_yet" : "yes",
    text,
    note: beyond === undefined ? REQUEST_NOTE : `${beyond} ${REQUEST_NOTE}`,
    timeline: timeline(appliedOn, canRequest),
  };
}
