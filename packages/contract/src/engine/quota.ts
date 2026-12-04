import type { Calculation, SourceClause } from "../types";
import type { Index, Located } from "./corpus";
import { parseNumeral, parseQuantity } from "./operands";
import { normalize } from "./text";

/**
 * CONTA DE COTAS. Quantas cotas cabem num valor em dólar: a taxa fixa sai do valor e o resto é dividido pelo preço da
 * cota. A taxa vem do item da Tabela de Taxas vigente que a define por aquisição ("taxa fixa ... de US$ 10 por
 * aquisição"); sem esse item, não há conta. Nenhum documento define arredondamento nem fração de cota: a conta dá o
 * quociente exato, e a resposta avisa quando ele não é inteiro.
 */

/** "1980" e "10.5": o número como a conta mostra. */
const plainNumber = (value: number): string => String(value);

/**
 * `(amountUsd - feeUsd) / quotaPrice`, exato e nunca negativo. A conta é feita em centavos, para 0,1 + 0,2 não virar
 * 0,30000000000000004. Undefined com preço de cota zero, valor negativo, número não finito ou valor com mais de 2
 * casas decimais (dólar não tem fração de centavo).
 */
export function quotaCalculation(amountUsd: number, feeUsd: number, quotaPrice: number): Calculation | undefined {
  if (![amountUsd, feeUsd, quotaPrice].every((n) => Number.isFinite(n) && n >= 0)) return undefined;
  const cents = (value: number): number => Math.round(value * 100);
  if (![amountUsd, feeUsd, quotaPrice].every((n) => Math.abs(cents(n) - n * 100) < 1e-6)) return undefined;
  if (cents(quotaPrice) <= 0 || ![amountUsd, feeUsd, quotaPrice].every((n) => Number.isSafeInteger(cents(n)))) return undefined;
  const result = Math.max(0, (cents(amountUsd) - cents(feeUsd)) / cents(quotaPrice));
  return { expression: `(${plainNumber(amountUsd)} - ${plainNumber(feeUsd)}) / ${plainNumber(quotaPrice)}`, result, unit: "cotas" };
}

/** "197,5" quando o número tem até duas casas; senão, com duas casas e a palavra "cerca de". */
function quotaNumber(value: number): string {
  const exact = Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
  const text = exact ? String(Math.round(value * 100) / 100) : value.toFixed(2);
  return `${exact ? "" : "cerca de "}${text.replace(".", ",")}`;
}

/** A frase da conta e, quando o resultado não é inteiro, a nota de que nenhum documento define o que fazer com a fração. */
export function quotaReply(calculation: Calculation): { text: string; note?: string } {
  const { expression, result } = calculation;
  if (result <= 0) return { text: `Não sobra saldo para comprar cotas: ${expression}.` };
  if (Number.isInteger(result)) return { text: `Dá para comprar ${result} ${result === 1 ? "cota" : "cotas"}: ${expression}.` };
  const shown = quotaNumber(result);
  return {
    text: `A conta dá ${shown} cotas: ${expression}.`,
    note: `O resultado ${shown.startsWith("cerca") ? "é" : "exato é"} ${shown} cotas. Os documentos não definem arredondamento nem fração de cota; confirme com uma pessoa do atendimento.`,
  };
}

/** O item da taxa fixa por aquisição e o valor dela, lido do texto do item. */
export interface FeeItem {
  item: Located;
  feeUsd: number;
  /** O item que diz que o saldo, depois da taxa, é dividido pelo valor da cota do dia, quando a base tem. */
  quotaDay?: Located;
}

/** Valor em dólar escrito num texto: "US$ 10,00" → 10. */
function dollarsIn(text: string): number | undefined {
  const match = /us\$\s*(\d[\d.,]*\d|\d)/.exec(normalize(text));
  return match?.[1] === undefined ? undefined : parseNumeral(match[1]);
}

/**
 * O item vigente da taxa fixa por aquisição, na Tabela de Taxas ("taxa fixa ... de US$ 10 por aquisição"), com o
 * valor. A pergunta da FAQ que repete o item (com `ref`) não conta: o valor sai do item oficial.
 */
export function feeItem(index: Index): FeeItem | undefined {
  const official = (clause: SourceClause): boolean => clause.divergent === undefined && clause.ref === undefined;
  for (const doc of index.docs) {
    if (doc.title !== "Taxas") continue;
    for (const clause of doc.clauses) {
      if (!official(clause) || !/\btaxa fixa\b.*\bpor aquisicao\b/.test(normalize(clause.text))) continue;
      const feeUsd = dollarsIn(clause.text);
      if (feeUsd === undefined) continue;
      const found: FeeItem = { item: { doc, clause }, feeUsd };
      for (const other of index.docs) {
        const quotaDay = other.clauses.find((c) => official(c) && /\bvalor da cota do dia\b/.test(normalize(c.text)));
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

/**
 * O valor fica entre os dois lados de um assunto divergente que fala de mínimo em dólar (a aplicação mínima): a nota
 * diz que os documentos divergem, sem escolher lado. Os valores saem dos itens divergentes vigentes.
 */
export function minimumNote(index: Index, amountUsd: number): string | undefined {
  const byTopic = new Map<string, number[]>();
  for (const { clause } of index.entries) {
    if (clause.divergent === undefined || !/\bminim/.test(normalize(clause.text))) continue;
    const value = dollarsIn(clause.text);
    if (value === undefined) continue;
    byTopic.set(clause.divergent.topic, [...(byTopic.get(clause.divergent.topic) ?? []), value]);
  }
  for (const [topic, values] of byTopic) {
    const sorted = [...new Set(values)].sort((a, b) => a - b);
    const low = sorted[0];
    const high = sorted[sorted.length - 1];
    if (low === undefined || high === undefined || low === high || amountUsd < low || amountUsd >= high) continue;
    const sides = sorted.map((value) => `US$ ${plainNumber(value)}`).join(" ou ");
    return `Os documentos dizem coisas diferentes sobre ${topic} (${sides}), e o valor fica entre os dois: confirme com uma pessoa do atendimento.`;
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
  // "a cota vale US$ 10", "a cota for US$ 20", "cotas de US$ 20", "preço da cota: US$ 10", ou "US$ 10 por cota", "US$ 10 cada cota".
  const isPrice = (m: Mention): boolean =>
    /\bcotas?\s*(?:(?:vale|valem|custa|custam|for|seja|fosse|sera|ficar(?:\s+em)?|a|de|por|e|esta|sai|=|:)\s*){1,3}$/.test(
      text.slice(Math.max(0, m.start - 30), m.start),
    ) || /^\s*(?:por|cada|a)\s+cota\b/.test(text.slice(m.end, m.end + 15));
  const prices = mentions.filter(isPrice);
  if (prices.length !== 1) return undefined;
  const price = prices[0];
  const amount = mentions.find((m) => m !== price);
  if (!price || !amount) return undefined;
  return { amountUsd: { value: amount.value, span: amount.span }, quotaPrice: { value: price.value, span: price.span } };
}

/** A pergunta pede quantidade de cotas com dois valores em dólar (mesmo sem reconhecer qual é o preço da cota). */
export function isUnresolvedQuotaQuestion(question: string): boolean {
  const text = normalize(question);
  if (!/\bcotas?\b/.test(text) || !QUANTITY.test(text) || /r\$|\breais\b/.test(text)) return false;
  const mentions = dollarMentions(question);
  return mentions !== undefined && mentions.length === 2;
}
