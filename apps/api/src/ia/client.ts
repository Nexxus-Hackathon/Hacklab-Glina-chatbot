import type { IaUnderstandRequest, IaUnderstandResponse } from "@app/contract";

/**
 * O SERVIÇO DE IA visto pela API: manda a pergunta preparada e recebe o que a IA entendeu, já validado pelo contrato
 * interno (`parseIaUnderstandResponse`). Quem implementa respeita o `signal` (prazo) e lança `IaError` quando não há
 * resposta que sirva. Quem chama nunca deixa o erro chegar à tela: cai no motor de regras.
 */
export interface IaClient {
  /** Nome curto para o log, como "http" ou "fake". */
  readonly name: string;
  understand(request: IaUnderstandRequest, signal: AbortSignal): Promise<IaUnderstandResponse>;
}

/**
 * unavailable: não respondeu (rede, HTTP 5xx): falha de infraestrutura. invalid: respondeu fora do contrato, ou
 * recusou o pedido (HTTP 4xx). timeout: estourou o prazo.
 */
export type IaErrorKind = "unavailable" | "invalid" | "timeout";

export class IaError extends Error {
  constructor(
    readonly kind: IaErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "IaError";
  }
}

/** Maior corpo de resposta aceito do serviço de IA: 64 KB. */
export const IA_MAX_BODY_BYTES = 64 * 1024;

/** Uma promessa que rejeita com `IaError("timeout")` quando o sinal aborta. */
export function abortable<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(new IaError("timeout", "deadline reached before the call"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new IaError("timeout", "deadline reached"));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
