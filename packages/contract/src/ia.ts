import { isIsoDate } from "./validate";

/**
 * CONTRATO INTERNO entre a API e o serviço de IA (POST /v1/understand), na rede interna do Docker.
 *
 * A IA só entende a pergunta: escolhe os itens dos documentos, diz se a base cobre o assunto e extrai os números
 * da pergunta. Quem decide a resposta, faz as contas e monta o texto é a API. O serviço de IA valida os mesmos
 * exemplos de `fixtures/ia/`, para os dois lados não se desencontrarem.
 *
 * A validação é estrita: campo desconhecido, tipo errado ou valor fora da lista recusa a resposta inteira, e a API
 * cai no motor de regras.
 */

/** Corpo de POST /v1/understand. */
export interface IaUnderstandRequest {
  /** Identifica o pedido nos logs dos dois lados. */
  requestId: string;
  /** A pergunta já validada e normalizada pela API. */
  question: string;
  /** AAAA-MM-DD: a data em que a vigência foi calculada. */
  referenceDate: string;
  /** Identifica a versão da base de documentos, para a IA buscar na mesma base que a API usa. */
  baseVersion: string;
  /** Os itens que podem ser escolhidos, como "regulamento-v2#7.2": só os vigentes na data de referência. */
  allowedIds: string[];
  /** Quanto tempo a IA tem para responder, em milissegundos. */
  deadlineMs: number;
  /** 1 na primeira chamada, 2 na nova tentativa. */
  attempt: number;
  /** Só na nova tentativa: por que a resposta anterior foi recusada. */
  feedback?: string;
}

/**
 * answer: a base cobre a pergunta, pelos itens de `items`.
 * not_covered: a base não fala do assunto; a Lina diz que não sabe.
 * conflict: os itens de `items` dizem coisas diferentes sobre o assunto.
 */
export type IaAction = "answer" | "not_covered" | "conflict";

/**
 * yes / no / not_yet: a pergunta é de sim ou não ("ainda não" quando falta prazo).
 * value: a pergunta pede um número (taxa, prazo, cotas).
 * info: a pergunta pede uma explicação, ou não há o que decidir (como em not_covered).
 */
export type IaVerdict = "yes" | "no" | "not_yet" | "value" | "info";

/** Os números que a IA tirou da pergunta. A API confere cada um antes de usar. */
export interface IaOperands {
  /** Dias desde a aplicação ("duas semanas" = 14). */
  days?: number;
  /** Valor em dólares (US$ 1.980 = 1980). */
  amountUsd?: number;
  /** Preço da cota em dólares. */
  quotaPrice?: number;
  /** Quantos documentos do cadastro a pessoa já enviou. */
  docsSent?: number;
}

export type IaOperandName = keyof IaOperands;

/** De onde saiu um número: o valor e o trecho da pergunta, palavra por palavra. */
export interface IaEvidence {
  value: number;
  /** Trecho literal da pergunta, como "duas semanas". */
  span: string;
}

/** Pontuação de um item na busca, para medir se o item certo apareceu entre os candidatos. */
export interface IaRetrievalHit {
  /** "regulamento-v2#7.2" */
  id: string;
  /** Pontuação por termos. */
  bm25: number;
  /** Pontuação por semelhança de sentido. */
  dense: number;
  /** Pontuação final, da fusão das duas listas. */
  rrf: number;
}

/** Um provedor de modelo tentado, na ordem. */
export interface IaProviderTry {
  name: string;
  /** "ok", "timeout", "quota"...: texto livre, só para o log. */
  status: string;
}

/** O rastro da chamada. */
export interface IaMeta {
  /** O provedor que respondeu. */
  provider: string;
  model: string;
  latencyMs: number;
  /** Quantas chamadas ao modelo foram feitas, contando a nova tentativa. */
  attempts: number;
  tried: IaProviderTry[];
}

/** Resposta de POST /v1/understand quando a IA entendeu a pergunta. */
export interface IaUnderstandResponseOk {
  status: "ok";
  action: IaAction;
  /** Ids escolhidos, o principal primeiro. Todos estão em `allowedIds`. Vazia em not_covered. */
  items: string[];
  verdict: IaVerdict;
  operands?: IaOperands;
  /** Uma entrada por número de `operands`. */
  evidence?: Partial<Record<IaOperandName, IaEvidence>>;
  /** Os candidatos da busca, do melhor para o pior. */
  retrieval: IaRetrievalHit[];
  meta: IaMeta;
}

/** timeout: estourou `deadlineMs`. quota: os provedores recusaram por limite. invalid_json: o modelo não devolveu o formato. */
export type IaFailureReason = "timeout" | "quota" | "invalid_json" | "all_providers_failed";

/** Resposta de POST /v1/understand quando a IA não conseguiu (HTTP 200). A API cai no motor de regras. */
export interface IaUnderstandResponseFailed {
  status: "failed";
  reason: IaFailureReason;
}

export type IaUnderstandResponse = IaUnderstandResponseOk | IaUnderstandResponseFailed;

/** Resultado da validação: o valor tipado ou o que está errado. Nunca lança. */
export type IaParsed<T> = { ok: true; value: T } | { ok: false; error: string };

export const IA_ACTIONS: readonly IaAction[] = ["answer", "not_covered", "conflict"];
export const IA_VERDICTS: readonly IaVerdict[] = ["yes", "no", "not_yet", "value", "info"];
export const IA_FAILURE_REASONS: readonly IaFailureReason[] = ["timeout", "quota", "invalid_json", "all_providers_failed"];
export const IA_OPERAND_NAMES: readonly IaOperandName[] = ["days", "amountUsd", "quotaPrice", "docsSent"];

/** Tetos da resposta: itens escolhidos (sem repetir), candidatos da busca e tamanho do trecho de cada número. */
export const IA_LIMITS = { items: 5, retrieval: 50, span: 200 } as const;

/** Erro de validação, carregado até o topo com o caminho do campo. */
class Invalid extends Error {}

const fail = (path: string, problem: string): never => {
  throw new Invalid(`${path} ${problem}`);
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Confere que é um objeto só com os campos permitidos. */
function record(v: unknown, path: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isRecord(v)) return fail(path, "must be an object.");
  for (const key of Object.keys(v)) if (!allowed.includes(key)) fail(`${path}.${key}`, "is not a known field.");
  return v;
}

function text(v: unknown, path: string): string {
  if (typeof v !== "string" || !v.trim()) return fail(path, "must be non-empty text.");
  return v;
}

function num(v: unknown, path: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fail(path, "must be a finite number.");
  return v;
}

function nonNegative(v: unknown, path: string): number {
  const n = num(v, path);
  if (n < 0) fail(path, "must not be negative.");
  return n;
}

function integer(v: unknown, path: string, min: number): number {
  const n = num(v, path);
  if (!Number.isInteger(n) || n < min) fail(path, `must be an integer of at least ${min}.`);
  return n;
}

function oneOf<T extends string>(v: unknown, path: string, options: readonly T[]): T {
  if (typeof v !== "string" || !(options as readonly string[]).includes(v)) return fail(path, `must be one of ${options.join(", ")}.`);
  return v as T;
}

function list<T>(v: unknown, path: string, each: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(v)) return fail(path, "must be a list.");
  return v.map((item, i) => each(item, `${path}[${i}]`));
}

/** Id de item no formato "documento#seção", como "regulamento-v2#7.2". */
function itemId(v: unknown, path: string): string {
  const id = text(v, path);
  if (!/^[a-z0-9-]+#[0-9]+(\.[0-9]+)*$/.test(id)) fail(path, 'must look like "regulamento-v2#7.2".');
  return id;
}

/** Roda a validação e transforma o erro em resultado. Outro erro é bug do validador e sobe. */
function run<T>(build: () => T): IaParsed<T> {
  try {
    return { ok: true, value: build() };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

const REQUEST_FIELDS = ["requestId", "question", "referenceDate", "baseVersion", "allowedIds", "deadlineMs", "attempt", "feedback"] as const;

export function parseIaUnderstandRequest(json: unknown): IaParsed<IaUnderstandRequest> {
  return run(() => {
    const body = record(json, "request", REQUEST_FIELDS);
    if (!isIsoDate(body.referenceDate)) fail("request.referenceDate", "must be a real date in the format YYYY-MM-DD.");
    const request: IaUnderstandRequest = {
      requestId: text(body.requestId, "request.requestId"),
      question: text(body.question, "request.question"),
      referenceDate: body.referenceDate as string,
      baseVersion: text(body.baseVersion, "request.baseVersion"),
      allowedIds: list(body.allowedIds, "request.allowedIds", itemId),
      deadlineMs: integer(body.deadlineMs, "request.deadlineMs", 1),
      attempt: integer(body.attempt, "request.attempt", 1),
    };
    if (body.feedback !== undefined) request.feedback = text(body.feedback, "request.feedback");
    return request;
  });
}

const OK_FIELDS = ["status", "action", "items", "verdict", "operands", "evidence", "retrieval", "meta"] as const;
const FAILED_FIELDS = ["status", "reason"] as const;

function operands(v: unknown, path: string): IaOperands {
  const body = record(v, path, IA_OPERAND_NAMES);
  const out: IaOperands = {};
  if (body.days !== undefined) out.days = integer(body.days, `${path}.days`, 0);
  if (body.amountUsd !== undefined) out.amountUsd = nonNegative(body.amountUsd, `${path}.amountUsd`);
  if (body.quotaPrice !== undefined) out.quotaPrice = nonNegative(body.quotaPrice, `${path}.quotaPrice`);
  if (body.docsSent !== undefined) out.docsSent = integer(body.docsSent, `${path}.docsSent`, 0);
  return out;
}

function evidence(v: unknown, path: string, given: IaOperands | undefined): Partial<Record<IaOperandName, IaEvidence>> {
  const body = record(v, path, IA_OPERAND_NAMES);
  const out: Partial<Record<IaOperandName, IaEvidence>> = {};
  for (const name of IA_OPERAND_NAMES) {
    if (body[name] === undefined) continue;
    // Prova de um número que não veio em `operands` não prova nada.
    if (given?.[name] === undefined) fail(`${path}.${name}`, "has no matching operand.");
    const entry = record(body[name], `${path}.${name}`, ["value", "span"]);
    const span = text(entry.span, `${path}.${name}.span`);
    if (span.length > IA_LIMITS.span) fail(`${path}.${name}.span`, `must have at most ${IA_LIMITS.span} characters.`);
    out[name] = { value: num(entry.value, `${path}.${name}.value`), span };
  }
  return out;
}

function retrievalHit(v: unknown, path: string): IaRetrievalHit {
  const hit = record(v, path, ["id", "bm25", "dense", "rrf"]);
  return { id: itemId(hit.id, `${path}.id`), bm25: num(hit.bm25, `${path}.bm25`), dense: num(hit.dense, `${path}.dense`), rrf: num(hit.rrf, `${path}.rrf`) };
}

function providerTry(v: unknown, path: string): IaProviderTry {
  const t = record(v, path, ["name", "status"]);
  return { name: text(t.name, `${path}.name`), status: text(t.status, `${path}.status`) };
}

function meta(v: unknown, path: string): IaMeta {
  const m = record(v, path, ["provider", "model", "latencyMs", "attempts", "tried"]);
  return {
    provider: text(m.provider, `${path}.provider`),
    model: text(m.model, `${path}.model`),
    latencyMs: nonNegative(m.latencyMs, `${path}.latencyMs`),
    attempts: integer(m.attempts, `${path}.attempts`, 1),
    tried: list(m.tried, `${path}.tried`, providerTry),
  };
}

/** Valida a resposta do serviço de IA. Qualquer coisa fora do contrato vira erro, nunca exceção. */
export function parseIaUnderstandResponse(json: unknown): IaParsed<IaUnderstandResponse> {
  return run((): IaUnderstandResponse => {
    if (!isRecord(json)) return fail("response", "must be an object.");
    const status = oneOf(json.status, "response.status", ["ok", "failed"] as const);
    if (status === "failed") {
      const body = record(json, "response", FAILED_FIELDS);
      return { status, reason: oneOf(body.reason, "response.reason", IA_FAILURE_REASONS) };
    }
    const body = record(json, "response", OK_FIELDS);
    const action = oneOf(body.action, "response.action", IA_ACTIONS);
    const items = list(body.items, "response.items", itemId);
    if (items.length > IA_LIMITS.items) fail("response.items", `must have at most ${IA_LIMITS.items} items.`);
    if (new Set(items).size !== items.length) fail("response.items", "must not repeat an item.");
    if (Array.isArray(body.retrieval) && body.retrieval.length > IA_LIMITS.retrieval) {
      fail("response.retrieval", `must have at most ${IA_LIMITS.retrieval} hits.`);
    }
    if (action !== "not_covered" && items.length === 0) fail("response.items", `must not be empty when action is ${action}.`);
    if (action === "not_covered" && items.length > 0) fail("response.items", "must be empty when action is not_covered.");
    const response: IaUnderstandResponseOk = {
      status,
      action,
      items,
      verdict: oneOf(body.verdict, "response.verdict", IA_VERDICTS),
      retrieval: list(body.retrieval, "response.retrieval", retrievalHit),
      meta: meta(body.meta, "response.meta"),
    };
    if (body.operands !== undefined) response.operands = operands(body.operands, "response.operands");
    if (body.evidence !== undefined) response.evidence = evidence(body.evidence, "response.evidence", response.operands);
    return response;
  });
}
