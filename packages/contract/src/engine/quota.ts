import type { Calculation } from "../types";
import type { Index, Located } from "./corpus";
import { parseNumeral, parseQuantity } from "./operands";
import { normalize } from "./text";

/**
 * CONTA DE COTAS. Quantas cotas cabem num valor em dólar: a tarifa da operação sai do valor e o resto é dividido pelo
 * preço da cota, arredondando para baixo. A tarifa vem do item da Tabela de Taxas vigente ("Tarifa por operação:
 * US$ 10,00"); sem esse item, não há conta.
 */

/** "1980" e "10.5": o número como a conta mostra. */
const plainNumber = (value: number): string => String(value);

/**
 * `(amountUsd - feeUsd) / quotaPrice`, arredondado para baixo e nunca negativo. A conta é feita em centavos, para
 * 0,1 + 0,2 não virar 0,30000000000000004. Undefined com preço de cota zero, valor negativo, número não finito ou
 * valor com mais de 2 casas decimais (dólar não tem fração de centavo).
 */
export function quotaCalculation(amountUsd: number, feeUsd: number, quotaPrice: number): Calculation | undefined {
  if (![amountUsd, feeUsd, quotaPrice].every((n) => Number.isFinite(n) && n >= 0)) return undefined;
  const cents = (value: number): number => Math.round(value * 100);
  if (![amountUsd, feeUsd, quotaPrice].every((n) => Math.abs(cents(n) - n * 100) < 1e-6)) return undefined;
  if (cents(quotaPrice) <= 0 || ![amountUsd, feeUsd, quotaPrice].every((n) => Number.isSafeInteger(cents(n)))) return undefined;
  const result = Math.max(0, Math.floor((cents(amountUsd) - cents(feeUsd)) / cents(quotaPrice)));
  return { expression: `(${plainNumber(amountUsd)} - ${plainNumber(feeUsd)}) / ${plainNumber(quotaPrice)}`, result, unit: "cotas" };
}

/** O item da tarifa por operação e o valor dela, lido do texto do item. */
export interface FeeItem {
  item: Located;
  feeUsd: number;
  /** O item que diz que aplicação é operação (paga a tarifa), quando a tabela tem. */
  operations?: Located;
  /** O item que diz qual cota a aplicação usa ("cota do dia útil seguinte"), quando a base tem. */
  quotaDay?: Located;
}

/** Valor em dólar escrito num texto: "US$ 10,00" → 10. */
function dollarsIn(text: string): number | undefined {
  const match = /us\$\s*(\d[\d.,]*\d|\d)/.exec(normalize(text));
  return match?.[1] === undefined ? undefined : parseNumeral(match[1]);
}

/** O item vigente da tarifa por operação ("Tarifa por operação: US$ 10,00"), com o valor. */
export function feeItem(index: Index): FeeItem | undefined {
  for (const doc of index.docs) {
    for (const clause of doc.clauses) {
      if (clause.divergent !== undefined || !/\btarifa por operacao\b/.test(normalize(clause.text))) continue;
      const feeUsd = dollarsIn(clause.text);
      if (feeUsd === undefined) continue;
      const found: FeeItem = { item: { doc, clause }, feeUsd };
      const operations = doc.clauses.find((c) => c.divergent === undefined && /\baplicacao\b.*\boperacoes\b/.test(normalize(c.text)));
      if (operations) found.operations = { doc, clause: operations };
      for (const other of index.docs) {
        const quotaDay = other.clauses.find((c) => c.divergent === undefined && /\bcota do dia util seguinte\b/.test(normalize(c.text)));
        if (quotaDay) {
          found.quotaDay = { doc: other, clause: quotaDay };
          break;
        }
      }
      return found;
    }
  }
  return undefined;
}

/** Um valor em dólar escrito na pergunta, com o trecho e a posição. */
interface Mention {
  value: number;
  span: string;
  start: number;
  end: number;
}

/** "US$ 1.980", "$10", "1.980 dólares", "10 USD". */
const DOLLARS = /(?:us\$|u\$s|\$)\s*(?:\d[\d.,]*\d|\d)|(?:\d[\d.,]*\d|\d)\s*(?:dolares|dolar|dollars|dollar|usd)\b/g;

function dollarMentions(question: string): Mention[] | undefined {
  const text = normalize(question);
  const mentions: Mention[] = [];
  for (const match of text.matchAll(DOLLARS)) {
    const quantity = parseQuantity(match[0]);
    if (!quantity || quantity.unit !== "usd") return undefined;
    // O trecho sai do texto normalizado: a conferência compara sem acento e sem maiúscula.
    const start = match.index ?? 0;
    mentions.push({ value: quantity.value, span: match[0], start, end: start + match[0].length });
  }
  return mentions;
}

/** O que a pergunta de cotas traz: o valor, o preço da cota e os trechos de cada um. */
export interface QuotaQuestion {
  amountUsd: { value: number; span: string };
  quotaPrice: { value: number; span: string };
}

/** A pergunta pede uma quantidade: "quantas", "dá para comprar", "how many". */
const QUANTITY = /\b(quantas|quantos|da para comprar|da pra comprar|consigo comprar|posso comprar|how many)\b/;

/**
 * "Converto US$ 1.980 e a cota vale US$ 10, quantas compro?": pede uma quantidade, traz dois valores em dólar, e um
 * deles é o preço da cota ("a cota vale US$ 10", "US$ 10 por cota"). Sem "cota", sem pedir quantidade, com reais
 * (precisaria do câmbio do dia, que a base não traz) ou com outro número de valores, não é pergunta de cotas.
 */
export function parseQuotaQuestion(question: string): QuotaQuestion | undefined {
  const text = normalize(question);
  if (!/\bcotas?\b/.test(text) || !QUANTITY.test(text) || /r\$|\breais\b/.test(text)) return undefined;
  const mentions = dollarMentions(question);
  if (!mentions || mentions.length !== 2) return undefined;
  // "a cota vale US$ 10", "cotas de US$ 20", "preço da cota: US$ 10", ou "US$ 10 por cota", "US$ 10 cada cota".
  const isPrice = (m: Mention): boolean =>
    /\bcotas?\s*(?:(?:vale|valem|custa|custam|a|de|por|e|esta|sai|=|:)\s*){1,3}$/.test(text.slice(Math.max(0, m.start - 30), m.start)) ||
    /^\s*(?:por|cada|a)\s+cota\b/.test(text.slice(m.end, m.end + 15));
  const prices = mentions.filter(isPrice);
  if (prices.length !== 1) return undefined;
  const price = prices[0];
  const amount = mentions.find((m) => m !== price);
  if (!price || !amount) return undefined;
  return { amountUsd: { value: amount.value, span: amount.span }, quotaPrice: { value: price.value, span: price.span } };
}
