import { normalize } from "./text";

/**
 * CONTA DE DIAS PARA RESGATE. Função pura compartilhada entre o motor da API e o motor de exemplo para distinguir
 * perguntas sobre pedir antes do prazo ("antes de 30 dias", "menos de 30 dias") da idade da aplicação ("com 20 dias",
 * "30 dias depois").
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
      return `Não. O pedido de resgate só pode ser feito a partir de ${minDays} dias da aplicação.`;
    }
    return `Sim. Já pode pedir o resgate a partir de ${minDays} dias da aplicação.`;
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
