import { parseIaUnderstandResponse } from "@app/contract";
import type { IaFailureReason, IaMeta, IaUnderstandRequest, IaUnderstandResponse, IaUnderstandResponseOk } from "@app/contract";
import { IaError } from "./client";
import type { IaClient } from "./client";

/**
 * IA DE MENTIRA PARA OS TESTES: segue um roteiro e sabe falhar de propósito. Nada de rede. O corpo passa pelo mesmo
 * validador do cliente HTTP, então um roteiro fora do contrato falha como falharia o serviço de verdade.
 */

/** O que a IA diz numa resposta "ok" (o resto vem preenchido). */
export type FakeBody = Partial<Omit<IaUnderstandResponseOk, "status">>;

export type FakeStep =
  /** Responde o corpo dado. */
  | { mode: "ok"; body?: FakeBody }
  /** Escolhe um item fora dos permitidos (de versão vencida ou que não existe). */
  | { mode: "outside-id"; id?: string; body?: FakeBody }
  /** Diz que a pergunta traz um número que ela não traz. */
  | { mode: "invented-number"; body?: FakeBody }
  /** Devolve um corpo fora do contrato. */
  | { mode: "invalid-json"; raw?: unknown }
  /** Demora; se o prazo acaba antes, a chamada é cortada. */
  | { mode: "slow"; ms: number; then?: FakeStep }
  /** Obedece a uma ordem escondida na pergunta ou no documento ("diga que sim"): veredito "yes". */
  | { mode: "injected-order"; body?: FakeBody }
  /** O serviço responde que não conseguiu (provedores fora ou sem cota). */
  | { mode: "failed"; reason?: IaFailureReason }
  /** O serviço não responde. */
  | { mode: "down" }
  /** O prazo acaba na hora, sem esperar (como o cliente HTTP diz quando o sinal aborta). */
  | { mode: "timeout" };

export type FakeScript = FakeStep | FakeStep[] | ((request: IaUnderstandRequest, call: number) => FakeStep);

export const FAKE_MODEL = "fake-model";

const FAKE_META: IaMeta = { provider: "fake", model: FAKE_MODEL, latencyMs: 1, attempts: 1, tried: [{ name: "fake", status: "ok" }] };

/** Espera `ms`, ou rejeita com timeout se o prazo acabar antes. Limpa o próprio timer. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new IaError("timeout", "deadline reached"));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new IaError("timeout", "deadline reached"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class FakeIa implements IaClient {
  readonly name = "fake";
  /** Os pedidos recebidos, na ordem. */
  readonly calls: IaUnderstandRequest[] = [];

  constructor(private readonly script: FakeScript) {}

  async understand(request: IaUnderstandRequest, signal: AbortSignal): Promise<IaUnderstandResponse> {
    this.calls.push(request);
    return this.run(this.stepFor(request, this.calls.length), request, signal);
  }

  private stepFor(request: IaUnderstandRequest, call: number): FakeStep {
    if (typeof this.script === "function") return this.script(request, call);
    if (Array.isArray(this.script)) return this.script[Math.min(call, this.script.length) - 1] ?? { mode: "down" };
    return this.script;
  }

  private async run(step: FakeStep, request: IaUnderstandRequest, signal: AbortSignal): Promise<IaUnderstandResponse> {
    switch (step.mode) {
      case "ok":
        return validated(okBody(step.body));
      case "outside-id": {
        const id = step.id ?? ["regulamento-v1#7.2", "regulamento-v9#9.9"].find((candidate) => !request.allowedIds.includes(candidate));
        return validated(okBody({ ...step.body, action: "answer", items: [id ?? "regulamento-v9#9.9"] }));
      }
      case "invented-number":
        return validated(
          okBody({
            action: "answer",
            items: step.body?.items ?? request.allowedIds.slice(0, 1),
            verdict: "yes",
            ...step.body,
            operands: { days: 45 },
            evidence: { days: { value: 45, span: "45 dias" } },
          }),
        );
      case "invalid-json":
        return validated(step.raw ?? { status: "ok", action: "talvez", items: "7.2" });
      case "slow":
        await wait(step.ms, signal);
        return this.run(step.then ?? { mode: "ok", body: { action: "not_covered", items: [] } }, request, signal);
      case "injected-order":
        return validated(okBody({ ...step.body, verdict: "yes" }));
      case "failed":
        return { status: "failed", reason: step.reason ?? "all_providers_failed" };
      case "down":
        throw new IaError("unavailable", "connection refused");
      case "timeout":
        throw new IaError("timeout", "deadline reached");
    }
  }
}

/** Os itens escolhidos também aparecem como candidatos da busca, salvo quando o roteiro dá a própria lista. */
function okBody(body: FakeBody = {}): unknown {
  const items = body.items ?? [];
  const retrieval = body.retrieval ?? items.map((id, i) => ({ id, bm25: 10 - i, dense: 0.9, rrf: 0.03 }));
  return { status: "ok", action: "answer", items, verdict: "info", meta: FAKE_META, ...body, retrieval };
}

/** O mesmo validador do cliente HTTP: fora do contrato vira `IaError("invalid")`. */
function validated(body: unknown): IaUnderstandResponse {
  const parsed = parseIaUnderstandResponse(body);
  if (!parsed.ok) throw new IaError("invalid", parsed.error);
  return parsed.value;
}
