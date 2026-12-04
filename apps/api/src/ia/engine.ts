import { performance } from "node:perf_hooks";
import { finish, internalsOf, prepare } from "@app/contract";
import type { Answer, AnswerFallback, ExplainReason, Finished, IaFailureReason, IaUnderstandRequest, IaUnderstandResponseOk, Prepared, SourceDocument } from "@app/contract";
import { CircuitBreaker } from "./breaker";
import { IaError, abortable } from "./client";
import type { IaClient, IaErrorKind } from "./client";
import { HttpIaClient } from "./http";

/**
 * O MOTOR DO POST /ask, COM OU SEM IA.
 *
 * 1. `prepare` decide pelas regras. Regra fechada (conta de dias, cotas, recusa, recomendação, divergência marcada,
 *    datas) responde aqui, sem IA, com `meta.origin = "rule"`. Com a IA desligada, todo o resto também.
 * 2. Com a IA ligada, a pergunta vai ao serviço de IA com os ids vigentes na data e o prazo que sobra do orçamento.
 * 3. `finish` confere o que voltou e monta a resposta (`origin = "ai"`). Recusada, uma nova tentativa com o motivo,
 *    se ainda houver tempo.
 * 4. Sem resposta que sirva (serviço fora, prazo, contrato, recusa, circuit breaker aberto, serviço sem cota), responde
 *    o motor de regras, com `origin = "ai-fallback"` e o motivo em `meta.fallback`. Erro da IA nunca chega à tela.
 *    O serviço sem cota (`reason: "quota"`) responde na hora: vira reserva imediata, sem nova tentativa, e não conta
 *    para o circuit breaker, porque o serviço está no ar.
 */

export const ASK_ENGINE = Symbol("ASK_ENGINE");

export interface IaConfig {
  /** LLM_ENABLED=1 liga a IA. Desligada (o padrão), a API responde só pelo motor de regras. */
  enabled: boolean;
  /** IA_URL: o serviço de IA na rede interna. */
  url: string;
  /** IA_TIMEOUT_MS: orçamento total da pergunta, em milissegundos, de 100 a 5000. */
  budgetMs: number;
}

export const IA_DEFAULTS = { url: "http://ia:8000", budgetMs: 5000 } as const;

export function iaConfigFrom(env: Record<string, string | undefined> = process.env): IaConfig {
  const flag = (env.LLM_ENABLED ?? "").trim().toLowerCase();
  const budget = Number.parseInt(env.IA_TIMEOUT_MS ?? "", 10);
  return {
    enabled: flag === "1" || flag === "true",
    url: env.IA_URL?.trim() || IA_DEFAULTS.url,
    budgetMs: Number.isFinite(budget) ? Math.min(IA_DEFAULTS.budgetMs, Math.max(100, budget)) : IA_DEFAULTS.budgetMs,
  };
}

/** Por que a resposta não veio da IA, quando ela estava ligada (vai em `meta.fallback`). */
export type IaFallback = AnswerFallback;

/** O que aconteceu com a IA nesta pergunta, para o log. Sem a pergunta e sem texto da IA. */
export interface IaTrace {
  /** Chamadas feitas ao serviço. */
  calls: number;
  fallback?: IaFallback;
  /** Quantas respostas a conferência recusou. */
  rejected: number;
  /** A resposta aceita escolheu como item principal um que não está entre os 20 primeiros do BM25 da API. */
  outsideBm25Top?: boolean;
}

export interface EngineAnswer {
  answer: Answer;
  reason: ExplainReason;
  /** Só quando a IA estava ligada e a pergunta não era regra fechada. */
  ia?: IaTrace;
  /**
   * Só no "não sei": o melhor item da busca do motor de regras, como "regulamento-v2#7.2", quando a busca achou algum.
   * É o item mais próximo da pergunta que ficou sem resposta (o painel do compliance conta), não uma citação.
   */
  nearest?: string;
}

export interface AskEngineOptions {
  /** Sem cliente, a IA está desligada. */
  client?: IaClient;
  budgetMs?: number;
  breaker?: CircuitBreaker;
  /** Relógio do orçamento, em milissegundos (o padrão é performance.now). */
  clock?: () => number;
  documents?: readonly SourceDocument[];
  /** Só para teste: a conferência e a montagem (o padrão é `finish` do contrato). */
  finish?: (prepared: Prepared, response: IaUnderstandResponseOk) => Finished;
}

/** O serviço respondeu `failed`: "no-budget" (sem cota), "timeout" (prazo no serviço) ou "failed" (o resto). */
type ServiceFailure = "no-budget" | "timeout" | "failed";

type CallOutcome = { ok: true; response: IaUnderstandResponseOk } | { ok: false; kind: IaErrorKind; service?: false } | { ok: false; kind: ServiceFailure; service: true };

export class AskEngine {
  /** Tempo guardado para conferir e montar a resposta depois que a IA responde: a chamada é cortada antes. */
  static readonly SAFETY_MS = 150;
  /** O prazo mandado ao serviço é este tanto menor que o corte, para ele desistir antes de a API cortar. */
  static readonly DEADLINE_MARGIN_MS = 200;
  /** Com menos tempo que isso, nem chama. */
  static readonly MIN_CALL_MS = 300;
  /** Nova tentativa só com pelo menos este tempo sobrando. */
  static readonly MIN_RETRY_MS = 1500;

  private readonly client: IaClient | undefined;
  private readonly budgetMs: number;
  private readonly breaker: CircuitBreaker;
  private readonly clock: () => number;
  private readonly documents: readonly SourceDocument[] | undefined;
  private readonly finish: (prepared: Prepared, response: IaUnderstandResponseOk) => Finished;

  constructor(opts: AskEngineOptions = {}) {
    this.client = opts.client;
    this.budgetMs = opts.budgetMs ?? IA_DEFAULTS.budgetMs;
    this.breaker = opts.breaker ?? new CircuitBreaker();
    this.clock = opts.clock ?? (() => performance.now());
    this.documents = opts.documents;
    this.finish = opts.finish ?? finish;
  }

  /** Lê LLM_ENABLED, IA_URL e IA_TIMEOUT_MS. */
  static fromEnv(env: Record<string, string | undefined> = process.env): AskEngine {
    const config = iaConfigFrom(env);
    return new AskEngine(config.enabled ? { client: new HttpIaClient(config.url), budgetMs: config.budgetMs } : { budgetMs: config.budgetMs });
  }

  get iaEnabled(): boolean {
    return this.client !== undefined;
  }

  /** `startedAt` (no relógio do motor) é quando o pedido chegou: o orçamento conta dali. */
  async answer(question: string, opts: { id: string; now: Date; referenceDate?: string; startedAt?: number }): Promise<EngineAnswer> {
    const startedAt = opts.startedAt ?? this.clock();
    const prepared = prepare(question, { id: opts.id, now: opts.now, referenceDate: opts.referenceDate, documents: this.documents });
    const result = await this.decide(prepared, opts.id, startedAt);
    const nearest = result.answer.kind === "abstained" ? nearestOf(prepared) : undefined;
    return nearest === undefined ? result : { ...result, nearest };
  }

  /** A resposta da pergunta preparada: a regra fechada, a da IA conferida ou a reserva. */
  private async decide(prepared: Prepared, requestId: string, startedAt: number): Promise<EngineAnswer> {
    if (prepared.closed || !this.client) return { answer: prepared.rule, reason: prepared.reason };

    const trace: IaTrace = { calls: 0, rejected: 0 };
    if (!this.breaker.allow()) return fallback(prepared, { ...trace, fallback: "breaker-open" });
    let feedback: string | undefined;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const remaining = this.budgetMs - (this.clock() - startedAt);
      if (remaining < (attempt === 1 ? AskEngine.MIN_CALL_MS : AskEngine.MIN_RETRY_MS)) {
        trace.fallback = trace.rejected > 0 ? "rejected" : "no-time";
        break;
      }
      const outcome = await this.call(this.client, prepared, { attempt, feedback, requestId, ms: remaining - AskEngine.SAFETY_MS });
      trace.calls += 1;
      if (!outcome.ok) {
        // Só infraestrutura conta para o breaker: rede, HTTP 5xx e prazo da primeira chamada. O serviço que responde
        // "failed" (inclusive sem cota) ou fora do contrato está no ar; o prazo da nova tentativa não diz nada sobre ele.
        if (outcome.service) this.breaker.success();
        else if (outcome.kind === "unavailable" || (outcome.kind === "timeout" && attempt === 1)) this.breaker.failure();
        else if (outcome.kind === "timeout") this.breaker.release();
        else this.breaker.success();
        trace.fallback = outcome.kind;
        break;
      }
      this.breaker.success();
      const finished = safeFinish(this.finish, prepared, outcome.response);
      if (finished.ok) {
        delete trace.fallback;
        if (finished.outsideBm25Top) trace.outsideBm25Top = true;
        return { answer: finished.answer, reason: finished.reason, ia: trace };
      }
      trace.rejected += 1;
      trace.fallback = "rejected";
      feedback = finished.problem;
    }
    return fallback(prepared, trace);
  }

  private async call(
    client: IaClient,
    prepared: Prepared,
    opts: { attempt: number; feedback: string | undefined; requestId: string; ms: number },
  ): Promise<CallOutcome> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, opts.ms));
    const request: IaUnderstandRequest = {
      requestId: opts.requestId,
      question: prepared.question,
      referenceDate: prepared.referenceDate,
      baseVersion: prepared.baseVersion,
      allowedIds: prepared.allowedIds,
      deadlineMs: Math.max(1, Math.floor(opts.ms - AskEngine.DEADLINE_MARGIN_MS)),
      attempt: opts.attempt,
    };
    if (opts.feedback !== undefined) request.feedback = opts.feedback;
    try {
      // O prazo vale mesmo para um cliente que ignore o sinal.
      const response = await abortable(controller.signal, client.understand(request, controller.signal));
      if (response.status === "failed") return { ok: false, kind: serviceFailure(response.reason), service: true };
      return { ok: true, response };
    } catch (error) {
      if (error instanceof IaError) return { ok: false, kind: error.kind };
      return { ok: false, kind: controller.signal.aborted ? "timeout" : "unavailable" };
    } finally {
      clearTimeout(timer);
    }
  }
}

function serviceFailure(reason: IaFailureReason): ServiceFailure {
  if (reason === "quota") return "no-budget";
  if (reason === "timeout") return "timeout";
  return "failed";
}

/** O melhor item da busca do motor de regras, "documento#item". Ausente quando nada casou. */
function nearestOf(prepared: Prepared): string | undefined {
  const best = internalsOf(prepared).decision.explanation.best;
  return best === undefined ? undefined : `${best.documentId}#${best.section}`;
}

/** A conferência e a montagem nunca derrubam a pergunta: o que lançar erro conta como resposta recusada. */
function safeFinish(check: (prepared: Prepared, response: IaUnderstandResponseOk) => Finished, prepared: Prepared, response: IaUnderstandResponseOk): Finished {
  try {
    return check(prepared, response);
  } catch (error) {
    return { ok: false, problem: `the answer could not be assembled (${error instanceof Error ? error.name : "error"}).` };
  }
}

/** A resposta do motor de regras, marcada como reserva da IA, com o motivo. */
function fallback(prepared: Prepared, trace: IaTrace): EngineAnswer {
  const meta = { ...prepared.rule.meta, origin: "ai-fallback" as const };
  const answer: Answer = { ...prepared.rule, meta: trace.fallback === undefined ? meta : { ...meta, fallback: trace.fallback } };
  return { answer, reason: prepared.reason, ia: trace };
}
