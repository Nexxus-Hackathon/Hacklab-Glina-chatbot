import { IA_OPERAND_NAMES } from "../ia";
import type { IaEvidence, IaOperandName, IaUnderstandResponseOk } from "../ia";
import type { Answer } from "../types";
import { MAX_DAYS, MIN_COVERAGE, abstainedAnswer, bm25Top, divergentAnswer, internalsOf, itemAnswer, joinNotes, metaOf, operandDaysReply, quotaAnswer, searchTermsOf, viaFaqNote } from "./answer";
import type { DayReply, ExplainReason, Prepared } from "./answer";
import { locateInForce, refOf } from "./corpus";
import type { Located } from "./corpus";
import { operandValue, spanInQuestion } from "./operands";
import { feeItem, parseQuotaQuestion } from "./quota";
import { textTerms } from "./text";

/**
 * CONFERIR A IA E MONTAR A RESPOSTA. A IA só diz o que entendeu: os itens, se a base cobre, o veredito e os números
 * da pergunta com o trecho de onde saíram. Aqui o código confere tudo e monta a resposta com as mesmas peças do
 * motor de regras: frase fixa, `plain` do item, conta feita pelo código e citações pelo id. Nenhum texto da IA entra
 * na resposta.
 *
 * Recusa a saída da IA quando:
 * - um item não está entre os vigentes na data (`allowedIds`) ou entre os candidatos da busca que o próprio serviço
 *   devolveu (`retrieval`), ou a pergunta da FAQ aponta para item que não vale;
 * - um número não tem trecho, o trecho não está na pergunta ou não se lê como aquele número;
 * - o veredito não bate com a conta do código (dias ou cotas);
 * - a pergunta é de custo e o item escolhido não nomeia o que se pergunta (`checkCostSubject`);
 * - a IA diz que há conflito em itens que a base não marca como divergentes.
 */

export type Finished =
  | {
      ok: true;
      answer: Answer;
      reason: ExplainReason;
      /** O item principal não está entre os 20 primeiros da busca BM25 da API. Só sinal, para o log. */
      outsideBm25Top?: boolean;
    }
  | { ok: false; problem: string };

/** Quantos primeiros da busca BM25 da API contam para o sinal `outsideBm25Top`. */
export const BM25_SIGNAL_TOP = 20;

/**
 * Nome de modelo publicado em `meta.model` e no registro: letras, algarismos e `._:/-@` (o Cloudflare Workers AI usa
 * "@cf/..."), até 64 caracteres. Fora do formato, vai "desconhecido".
 */
export function safeModelName(model: string): string {
  return /^[a-z0-9._:/@-]{1,64}$/i.test(model) ? model : "desconhecido";
}

const reject = (problem: string): Finished => ({ ok: false, problem });

/** Números iguais, sem tropeçar em 0,1 + 0,2. */
const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

/** Mais que 100 anos de aplicação não é pergunta de prazo: a conta de datas nem caberia no calendário. */
export const MAX_OPERAND_DAYS = MAX_DAYS;

/** Cada número que a IA tirou da pergunta tem trecho, o trecho está na pergunta e se lê como o mesmo número. */
export function checkOperands(question: string, understood: IaUnderstandResponseOk): string | undefined {
  const operands = understood.operands ?? {};
  const evidence: Partial<Record<IaOperandName, IaEvidence>> = understood.evidence ?? {};
  for (const name of IA_OPERAND_NAMES) {
    const value = operands[name];
    if (value === undefined) continue;
    const proof = evidence[name];
    if (!proof) return `operand ${name} has no evidence.`;
    if (!spanInQuestion(proof.span, question)) return `evidence for ${name} ("${proof.span}") is not in the question.`;
    const read = operandValue(name, proof.span);
    if (read === undefined) return `evidence for ${name} ("${proof.span}") does not read as ${name}.`;
    if (!same(read, proof.value) || !same(read, value)) return `operand ${name} = ${value} does not match its evidence "${proof.span}" (${read}).`;
  }
  if (operands.days !== undefined && operands.days > MAX_OPERAND_DAYS) return `operand days = ${operands.days} is out of range (at most ${MAX_OPERAND_DAYS}).`;
  return undefined;
}

/** O termo do glossário que junta "taxa", "tarifa", "custo", "custa", "cobra" e "pagar" (`SYNONYMS`, em text.ts). */
export const COST_TERM = "taxa";

/** Os termos de um item como a busca os conta: texto e palavras-chave. */
function itemTerms(item: Located): string[] {
  return textTerms([item.clause.text, ...(item.clause.keywords ?? [])].join(" "));
}

/**
 * Pergunta de custo: o item que a IA escolheu tem de nomear o que se pergunta. A Tabela de Taxas é uma lista fechada
 * de cobranças com nome (taxa fixa por aquisição, abertura e manutenção de conta, administração, performance, Pix,
 * extrato); custo de coisa que nenhum item nomeia não está nos documentos. Sem esta conferência, o termo de custo
 * sozinho liga qualquer pergunta de preço à taxa fixa por aquisição ("taxa de corretagem", "transferir para fora
 * do país"). A régua é a mesma que a busca exige do motor de regras: o item apontado pela IA (ou o oficial, quando
 * ela aponta a FAQ) cobre pelo menos `MIN_COVERAGE` dos termos da pergunta. Pergunta sem termo de custo não passa por
 * aqui: paráfrase sem as palavras do item continua sendo o que a IA resolve.
 */
export function checkCostSubject(prepared: Prepared, chosen: Located, main: Located): string | undefined {
  const asked = searchTermsOf(prepared);
  if (!asked.includes(COST_TERM)) return undefined;
  const named = new Set([...itemTerms(chosen), ...itemTerms(main)]);
  const missing = asked.filter((term) => !named.has(term));
  if ((asked.length - missing.length) / asked.length >= MIN_COVERAGE) return undefined;
  return `the question asks about a cost, and item ${refOf(main)} does not name what is asked (question terms not in the item: ${missing.join(", ")}). If no item names it, the action is not_covered.`;
}

/** A pergunta da FAQ vira o item oficial que ela aponta, se ele vale na data. */
function official(prepared: Prepared, item: Located): Located | undefined {
  const { ctx } = internalsOf(prepared);
  if (!item.clause.ref) return item;
  return locateInForce(ctx.search, `${item.clause.ref.documentId}#${item.clause.ref.section}`);
}

/** Confere o que a IA entendeu e monta a resposta, ou diz por que recusou. */
export function finish(prepared: Prepared, understood: IaUnderstandResponseOk): Finished {
  const { ctx, base } = internalsOf(prepared);
  const done = (answer: Answer, reason: ExplainReason): Finished => {
    const note = joinNotes(ctx.dateNote, answer.note);
    if (note !== undefined) answer.note = note;
    answer.meta = { origin: "ai", model: safeModelName(understood.meta.model), ...metaOf(ctx) };
    const first = understood.items[0];
    const finished: Finished = { ok: true, answer, reason };
    if (first !== undefined && !bm25Top(prepared, BM25_SIGNAL_TOP).includes(first)) finished.outsideBm25Top = true;
    return finished;
  };

  const allowed = new Set(prepared.allowedIds);
  // Item escolhido tem de ter vindo da busca do serviço: a IA escolhe entre os candidatos, não fora deles.
  const candidates = new Set(understood.retrieval.map((hit) => hit.id));
  const located: Located[] = [];
  for (const id of understood.items) {
    const item = allowed.has(id) ? locateInForce(ctx.search, id) : undefined;
    if (!item) return reject(`item ${id} is not one of the items in force on ${ctx.date}.`);
    if (!candidates.has(id)) return reject(`item ${id} is not among the retrieval candidates.`);
    located.push(item);
  }
  const operandProblem = checkOperands(prepared.question, understood);
  if (operandProblem !== undefined) return reject(operandProblem);

  if (understood.action === "not_covered") return done(abstainedAnswer(base), "not-covered");

  if (understood.action === "conflict") {
    // Conflito só vale em assunto marcado como divergente na base: o código decide, não a IA.
    for (const item of located) {
      const target = item.clause.divergent ? item : official(prepared, item);
      if (target?.clause.divergent) return done(divergentAnswer(ctx, base, target, target.clause.divergent), "divergent");
    }
    return reject("action is conflict, but none of the items is marked as divergent in the documents.");
  }

  const [first, ...rest] = located;
  if (!first) return reject("action is answer, but there are no items.");
  const main = official(prepared, first);
  if (!main) return reject(`item ${refOf(first)} points to an item that is not in force on ${ctx.date}.`);
  // Item divergente: a resposta é o conflito, com os dois lados, nunca um deles.
  const divergence = first.clause.divergent ?? main.clause.divergent;
  if (divergence) return done(divergentAnswer(ctx, base, first.clause.divergent ? first : main, divergence), "divergent");

  const operands = understood.operands ?? {};
  if (operands.amountUsd !== undefined && operands.quotaPrice !== undefined) {
    const fee = feeItem(ctx.search);
    if (!fee) return reject("there is no fee item in force to compute quotas.");
    if (understood.verdict !== "value") return reject(`verdict ${understood.verdict} does not match the quota calculation (value).`);
    const answer = quotaAnswer(ctx, base, fee, operands.amountUsd, operands.quotaPrice);
    if (!answer) return reject("the quota calculation does not close (quota price must be positive).");
    return done(answer, "quota");
  }

  const costProblem = checkCostSubject(prepared, first, main);
  if (costProblem !== undefined) return reject(costProblem);

  let day: DayReply | undefined;
  if (operands.days !== undefined && main.clause.minDays !== undefined) {
    day = operandDaysReply(ctx, main, operands.days, prepared.question);
    if (day && understood.verdict !== day.verdict) {
      return reject(`verdict ${understood.verdict} does not match the day count (${operands.days} days against a minimum of ${main.clause.minDays}: ${day.verdict}).`);
    }
  }

  const extra = rest
    .map((item) => official(prepared, item))
    .filter((item): item is Located => item !== undefined && item.clause.divergent === undefined);
  const viaFaq = viaFaqNote(first);
  return done(itemAnswer(ctx, base, main, day ? { day, viaFaq, extra } : { viaFaq, extra }), "match");
}

/** O que a IA devolveria se entendesse a pergunta como o motor de regras. */
export type Understanding = Pick<IaUnderstandResponseOk, "action" | "items" | "verdict" | "operands" | "evidence">;

/**
 * A decisão do motor de regras no vocabulário da IA. Com ela, o caminho completo (IA → conferência → montagem)
 * responde igual ao motor de regras: é o que prova que a montagem não muda a resposta.
 */
export function ruleUnderstanding(prepared: Prepared): Understanding {
  const { decision } = internalsOf(prepared);
  const answerWith = (item: Located): Understanding => ({ action: "answer", items: [refOf(item)], verdict: "info" });
  switch (decision.kind) {
    case "answered":
      return answerWith(decision.hit.entry);
    case "previous-deadline":
    case "recommend":
      return answerWith(decision.cited);
    case "refused":
      return decision.cited ? answerWith(decision.cited) : { action: "not_covered", items: [], verdict: "info" };
    case "divergent":
      return { action: "conflict", items: [refOf(decision.source)], verdict: "info" };
    case "quota": {
      const quota = parseQuotaQuestion(prepared.question);
      const understanding: Understanding = { action: "answer", items: [refOf(decision.fee.item)], verdict: "value" };
      if (quota) {
        understanding.operands = { amountUsd: quota.amountUsd.value, quotaPrice: quota.quotaPrice.value };
        understanding.evidence = { amountUsd: quota.amountUsd, quotaPrice: quota.quotaPrice };
      }
      return understanding;
    }
    default:
      return { action: "not_covered", items: [], verdict: "info" };
  }
}
