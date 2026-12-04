import { addDays, daysBetween, formatBr } from "../dates";
import type { TimelineStep } from "../types";
import { parseQuantity } from "./operands";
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

/** Até quatro palavras e uma unidade de tempo com número fixo de dias: semana e quinzena. */
const WEEK_UNIT = /\b((?:[a-z0-9]+\s+){0,4})(semanas?|quinzenas?|weeks?|fortnights?)\b/g;

/** A palavra é um número: "2", "duas", "uma". */
const isNumberWord = (word: string): boolean => parseQuantity(word)?.unit === "none";

/**
 * Semana e quinzena viram dias no texto normalizado, com o número lido por `parseQuantity`: "depois de duas semanas"
 * vira "depois de 14 dias", "uma quinzena" vira "15 dias". Sem número antes ("semana que vem", "quantas semanas"),
 * fica como está. Parcelas ligadas por "e" somam: "3 semanas e 10 dias" vira "31 dias". Mês e ano não viram dias:
 * não têm número fixo de dias.
 */
export function withDayUnits(normalized: string): string {
  let text = normalized.replace(WEEK_UNIT, (whole: string, before: string, unit: string) => {
    const words = before.trim().split(/\s+/).filter((word) => word.length > 0);
    // o número mais comprido que chega até a unidade: "vinte e uma semanas" é 21, não 1
    for (let i = 0; i < words.length; i += 1) {
      if (!isNumberWord(words[i] ?? "")) continue;
      const quantity = parseQuantity([...words.slice(i), unit].join(" "));
      if (quantity?.unit === "days") return [...words.slice(0, i), `${quantity.value} dias`].join(" ");
    }
    return whole;
  });
  // parcelas somadas: "3 semanas e 10 dias" é 21 + 10 = 31 dias
  for (let merged = text.replace(DAY_SUM, sumDays); merged !== text; merged = text.replace(DAY_SUM, sumDays)) text = merged;
  return text;
}

/** Duas parcelas em dias ligadas por "e": "21 dias e 10 dias". */
const DAY_SUM = /\b(\d{1,5})\s*dias?\s+e\s+(\d{1,5})\s*dias?\b/;
const sumDays = (_whole: string, a: string, b: string): string => `${Number(a) + Number(b)} dias`;

/** Duração em mês ou ano com número antes: "um mês", "seis meses", "2 anos". "Mês passado" e "ao ano" não contam. */
const MONTH_UNIT = /\b((?:[a-z0-9]+\s+){1,3})(mes|meses|ano|anos|months?|years?)\b/g;

/**
 * O trecho de duração em mês ou ano da pergunta, sem número fixo de dias (30 ou 31? 365 ou 366?): "fiquei seis
 * meses", "há um ano". Undefined quando não há. A resposta pede o número de dias ou a data.
 */
export function monthDuration(question: string): string | undefined {
  for (const match of normalize(question).matchAll(MONTH_UNIT)) {
    const words = (match[1] ?? "").trim().split(/\s+/);
    if (!isNumberWord(words[words.length - 1] ?? "")) continue;
    // o trecho começa no número: "vinte e quatro meses", sem as palavras de antes
    let start = words.length - 1;
    while (start > 0 && (isNumberWord(words[start - 1] ?? "") || words[start - 1] === "e")) start -= 1;
    if (words[start] === "e") start += 1;
    return [...words.slice(start), match[2] ?? ""].join(" ");
  }
  return undefined;
}

/**
 * Extrai a comparação de dias da pergunta. Com `bareAge`, qualquer "N dias" fora de expressão de antecedência conta
 * como idade/prazo citado (usado no motor da API quando a busca já escolheu um item com `minDays`).
 */
export function parseDayCondition(question: string, opts: { bareAge?: boolean } = {}): DayCondition | undefined {
  const normalized = withDayUnits(normalize(question));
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
  const normalized = withDayUnits(normalize(question));
  const condition = parseDayCondition(normalized);
  // semana e quinzena entram na busca como dias, que é como os documentos escrevem o prazo
  if (!condition || condition.relation !== "before") return normalized === normalize(question) ? question : normalized;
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
