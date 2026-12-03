import type { IaOperandName } from "../ia";
import { normalize } from "./text";

/**
 * NORMALIZADOR DE OPERANDOS. Lê o número de um trecho da pergunta para o código conferir o que a IA extraiu:
 * "duas semanas" = 14 dias, "uma quinzena" = 15 dias, "US$ 1.980" = 1980 dólares, "1,5%" = 1,5 por cento.
 *
 * Aceita algarismos no formato brasileiro ("1.980,50") e no inglês ("1,980.50"), e números por extenso até 999 e
 * "mil" ("cento e vinte e cinco", "dois mil e quinhentos"), em português e inglês. Na dúvida, não lê: devolve
 * `undefined`, e a resposta da IA é recusada. Mês e ano não viram dias (30 ou 31? 365 ou 366?).
 */

export type QuantityUnit = "days" | "usd" | "brl" | "percent" | "none";

export interface Quantity {
  value: number;
  unit: QuantityUnit;
}

/**
 * Um número escrito com algarismos. Separador seguido de exatamente 3 algarismos é de milhar ("1.980" e "1,980" =
 * 1980); com 1 ou 2, é decimal ("10,5", "10.50"). Com os dois separadores, o último é o decimal. Parte inteira "0"
 * é sempre decimal ("0,125").
 */
export function parseNumeral(token: string): number | undefined {
  const value = readNumeral(token.trim());
  // número grande demais não é valor de pergunta e quebraria as contas
  return value !== undefined && Number.isFinite(value) && value <= MAX_NUMERAL ? value : undefined;
}

/** Até um quatrilhão: acima disso a conta em centavos perde precisão. */
const MAX_NUMERAL = 1e15;

function readNumeral(text: string): number | undefined {
  if (!/^\d[\d.,]*$/.test(text) || /[.,]$/.test(text) || /[.,]{2}/.test(text)) return undefined;
  const dots = (text.match(/\./g) ?? []).length;
  const commas = (text.match(/,/g) ?? []).length;
  if (dots === 0 && commas === 0) return Number(text);
  if (dots > 0 && commas > 0) {
    const decimal = text.lastIndexOf(".") > text.lastIndexOf(",") ? "." : ",";
    const thousands = decimal === "." ? "," : ".";
    const [integer = "", fraction = ""] = text.split(decimal);
    if (text.split(decimal).length !== 2 || fraction.includes(thousands)) return undefined;
    if (!new RegExp(`^\\d{1,3}(\\${thousands}\\d{3})*$`).test(integer)) return undefined;
    return Number(`${integer.split(thousands).join("")}.${fraction}`);
  }
  const separator = dots > 0 ? "." : ",";
  const [integer = ""] = text.split(separator);
  const grouped = new RegExp(`^\\d{1,3}(\\${separator}\\d{3})+$`).test(text);
  if (grouped && integer !== "0") return Number(text.split(separator).join(""));
  if ((dots > 0 ? dots : commas) !== 1) return undefined;
  return Number(text.replace(",", "."));
}

/** Palavras de número, em português e inglês, sem acento. */
const WORDS: Record<string, number> = {
  um: 1, uma: 1, one: 1, dois: 2, duas: 2, two: 2, tres: 3, three: 3, quatro: 4, four: 4, cinco: 5, five: 5, seis: 6,
  six: 6, sete: 7, seven: 7, oito: 8, eight: 8, nove: 9, nine: 9, dez: 10, ten: 10, onze: 11, eleven: 11, doze: 12,
  twelve: 12, treze: 13, thirteen: 13, catorze: 14, quatorze: 14, fourteen: 14, quinze: 15, fifteen: 15, dezesseis: 16,
  sixteen: 16, dezessete: 17, seventeen: 17, dezoito: 18, eighteen: 18, dezenove: 19, nineteen: 19, vinte: 20,
  twenty: 20, trinta: 30, thirty: 30, quarenta: 40, forty: 40, cinquenta: 50, fifty: 50, sessenta: 60, sixty: 60,
  setenta: 70, seventy: 70, oitenta: 80, eighty: 80, noventa: 90, ninety: 90, cem: 100, cento: 100, duzentos: 200,
  duzentas: 200, trezentos: 300, trezentas: 300, quatrocentos: 400, quatrocentas: 400, quinhentos: 500,
  quinhentas: 500, seiscentos: 600, seiscentas: 600, setecentos: 700, setecentas: 700, oitocentos: 800,
  oitocentas: 800, novecentos: 900, novecentas: 900,
};

const CONNECTORS = new Set(["e", "and"]);

/** Classe de uma parcela: unidade (1 a 9), de 10 a 19, dezena (20 a 90) ou centena. */
const classOf = (value: number): number => (value >= 100 ? 3 : value >= 20 ? 2 : value >= 10 ? 1 : 0);

/**
 * Número por extenso: "cento e vinte e cinco" = 125, "dois mil e quinhentos" = 2500, "two hundred" = 200. Depois de
 * centena vem dezena ou unidade, depois de dezena (20 a 90) só unidade, e depois de 10 a 19 ou de unidade, nada:
 * "vinte trinta" e "dez cinco" não são números. Undefined se sobrar palavra que não é número.
 */
export function parseNumberWords(words: string[]): number | undefined {
  let total = 0;
  let group = 0;
  /** Classe da última parcela do grupo; 4 = grupo vazio. */
  let last = 4;
  let found = false;
  for (const word of words) {
    if (CONNECTORS.has(word)) continue;
    if (word === "mil" || word === "thousand") {
      total += (group === 0 ? 1 : group) * 1000;
      group = 0;
      last = 4;
      found = true;
      continue;
    }
    if (word === "hundred") {
      if (last !== 4 && last !== 0) return undefined;
      group = (group === 0 ? 1 : group) * 100;
      last = 3;
      found = true;
      continue;
    }
    const value = WORDS[word];
    if (value === undefined) return undefined;
    const kind = classOf(value);
    if (!(last === 4 || (last === 3 && kind < 3) || (last === 2 && kind === 0))) return undefined;
    group += value;
    last = kind;
    found = true;
  }
  return found ? total + group : undefined;
}

/** Palavras de unidade de tempo e quantos dias cada uma vale. Mês e ano ficam de fora de propósito. */
const DAY_UNITS: Record<string, number> = {
  dia: 1, dias: 1, day: 1, days: 1, semana: 7, semanas: 7, week: 7, weeks: 7, quinzena: 15, quinzenas: 15,
  fortnight: 14, fortnights: 14,
};
/** Unidade que vale 1 quando vem sem número: "semana que vem" não, mas "uma semana", "a week" e "quinzena" sim. */
const SINGULAR_UNITS = new Set(["semana", "week", "quinzena", "fortnight"]);
const UNSUPPORTED_TIME = /\b(mes|meses|month|months|ano|anos|year|years|hora|horas|hour|hours)\b/;
/** Palavras que podem aparecer junto do número sem mudar o valor. */
const FILLER = new Set(["de", "a", "an", "o", "the", "reais", "real", "dolar", "dolares", "dollar", "dollars", "usd", "brl"]);

/**
 * O valor de um trecho e a unidade: "duas semanas" → 14 dias; "US$ 1.980" → 1980 dólares; "R$ 50" → 50 reais;
 * "15%" → 15 por cento; "três" → 3 sem unidade. Undefined quando não há um número só, ou a unidade é mês, ano ou hora.
 */
export function parseQuantity(span: string): Quantity | undefined {
  const text = normalize(span).replace(/\s+/g, " ").trim();
  if (!text || UNSUPPORTED_TIME.test(text)) return undefined;
  const brl = /r\$|\breais\b|\breal\b|\bbrl\b/.test(text);
  const usd = /us\$|u\$s|\$|\bdolar(es)?\b|\bdollars?\b|\busd\b/.test(text.replace(/r\$/g, ""));
  const percent = /%|\bpor cento\b|\bpercent\b/.test(text);
  if ([brl, usd, percent].filter(Boolean).length > 1) return undefined;

  const numerals = text.match(/\d[\d.,]*\d|\d/g) ?? [];
  if (numerals.length > 1) return undefined;
  const words = text
    .replace(/r\$|us\$|u\$s|\$|%|\bpor cento\b|\bpercent\b/g, " ")
    .replace(/\d[\d.,]*\d|\d/g, " ")
    .split(/[^a-z]+/)
    .filter((word) => word.length > 0);

  const units = words.filter((word) => DAY_UNITS[word] !== undefined);
  if (units.length > 1) return undefined;
  const unitWord = units[0];
  const numberWords = words.filter((word) => DAY_UNITS[word] === undefined && !FILLER.has(word));

  let value: number | undefined;
  if (numerals.length === 1) {
    const numeral = parseNumeral(numerals[0] ?? "");
    if (numeral === undefined) return undefined;
    // "2 mil": algarismo com "mil" depois.
    if (numberWords.length === 1 && (numberWords[0] === "mil" || numberWords[0] === "thousand")) value = numeral * 1000;
    else if (numberWords.length === 0) value = numeral;
    else return undefined;
  } else if (numberWords.length > 0) {
    value = parseNumberWords(numberWords);
  } else if (unitWord !== undefined && SINGULAR_UNITS.has(unitWord)) {
    value = 1;
  }
  if (value === undefined) return undefined;

  if (unitWord !== undefined) {
    if (brl || usd || percent) return undefined;
    return { value: value * (DAY_UNITS[unitWord] ?? 1), unit: "days" };
  }
  if (brl) return { value, unit: "brl" };
  if (usd) return { value, unit: "usd" };
  if (percent) return { value, unit: "percent" };
  return { value, unit: "none" };
}

/**
 * O valor de um operando da IA lido do trecho que ela diz ter usado. `days` precisa de unidade de tempo; valores em
 * dólar aceitam "US$", "dólares" ou número sem unidade (nunca reais nem por cento); `docsSent` é contagem inteira.
 */
export function operandValue(name: IaOperandName, span: string): number | undefined {
  const quantity = parseQuantity(normalize(span).replace(/\b(documentos?|docs?|documents?|papeis)\b/g, " "));
  if (!quantity) return undefined;
  switch (name) {
    case "days":
      return quantity.unit === "days" ? quantity.value : undefined;
    case "amountUsd":
    case "quotaPrice":
      return quantity.unit === "usd" || quantity.unit === "none" ? quantity.value : undefined;
    case "docsSent":
      return quantity.unit === "none" && Number.isInteger(quantity.value) ? quantity.value : undefined;
  }
}

/** O trecho como a conferência compara: sem acento, minúsculo, espaços juntados. */
export function squash(text: string): string {
  return normalize(text).replace(/\s+/g, " ").trim();
}

const isWordChar = (char: string | undefined): boolean => char !== undefined && /[a-z0-9]/.test(char);
const isDigit = (char: string | undefined): boolean => char !== undefined && /[0-9]/.test(char);

/**
 * O trecho está na pergunta, palavra por palavra (sem contar acento, maiúscula e espaço repetido), e inteiro: colado
 * a ele não pode haver letra ou algarismo, nem ponto ou vírgula de número ("25 dias" não está em "125 dias", e
 * "US$ 10" não está em "US$ 10.000"). Pontuação de frase depois do trecho vale: "US$ 10, quantas?".
 */
export function spanInQuestion(span: string, question: string): boolean {
  const needle = squash(span);
  const haystack = squash(question);
  if (needle.length === 0) return false;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    const before = haystack[at - 1];
    const after = haystack[at + needle.length];
    const numberBefore = (before === "." || before === ",") && isDigit(haystack[at - 2]) && isDigit(needle[0]);
    const numberAfter = (after === "." || after === ",") && isDigit(haystack[at + needle.length + 1]) && isDigit(needle[needle.length - 1]);
    const glued = (isWordChar(before) && isWordChar(needle[0])) || (isWordChar(after) && isWordChar(needle[needle.length - 1]));
    if (!glued && !numberBefore && !numberAfter) return true;
  }
  return false;
}
