import { parseSpeak } from "@app/contract";
import type { Answer, DocumentSummary, DocumentText, Handoff, Health, Insights, Transcript } from "@app/contract";
import type { AppApi } from "./index";

/** Tempo máximo de uma chamada. Passou disso, a tela mostra o erro em vez de ficar procurando para sempre. */
export const TIMEOUT_MS = 10_000;

/**
 * Erro de uma chamada à API, com o status e a mensagem que ela mandou (0 quando nem chegou resposta). No 429
 * (perguntas demais do mesmo IP), `retryAfter` diz em quantos segundos dá para perguntar de novo.
 */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

/** Tempo máximo das rotas de voz: o áudio vai e volta, e o serviço de voz fica do outro lado da nossa API. */
export const VOICE_TIMEOUT_MS = 15_000;

/**
 * As chamadas reais, uma função por rota do contrato, para a API em `base` (o VITE_API_URL na tela; o endereço de uma
 * API de teste em http.api.test.ts).
 */
export function createHttpApi(base: string): AppApi {
  const root = base.replace(/\/$/, "");

  /** Faz a chamada e devolve a resposta se deu certo. Para no tempo máximo ou quando `signal` pede. */
  async function call(path: string, init: RequestInit, timeoutMs = TIMEOUT_MS, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(timeoutMs);
    // navegador sem AbortSignal.any: vale só o tempo máximo, e quem chamou confere o próprio signal depois
    const both = signal && typeof AbortSignal.any === "function" ? AbortSignal.any([timeout, signal]) : timeout;
    let res: Response;
    try {
      res = await fetch(root + path, { ...init, signal: both });
    } catch {
      throw new ApiRequestError(0, `API did not answer ${path} within ${timeoutMs / 1000} s`);
    }
    if (!res.ok) {
      // a API manda { statusCode, message, retryAfter? }; se vier outra coisa (um 502 do proxy, por exemplo), fica o status
      const body = await res.json().then((e: { message?: unknown; retryAfter?: unknown }) => e, () => undefined);
      const message = typeof body?.message === "string" ? body.message : `API answered ${res.status} on ${path}`;
      throw new ApiRequestError(res.status, message, typeof body?.retryAfter === "number" ? body.retryAfter : undefined);
    }
    return res;
  }

  async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const res = await call(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await res.json()) as T;
  }

  return {
    getHealth: () => request<Health>("/health"),
    getDocuments: () => request<DocumentSummary[]>("/documents"),
    getDocument: (id) => request<DocumentText>(`/documents/${encodeURIComponent(id)}`),
    ask: (req) => request<Answer>("/ask", "POST", req),
    // 204, sem corpo: basta não ter dado erro
    feedback: async (req) => {
      await call("/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req) });
    },
    handoff: (req) => request<Handoff>("/handoff", "POST", req),
    getInsights: () => request<Insights>("/insights"),

    transcribe: async (audio, lang, signal) => {
      const res = await call(`/voice/transcribe?lang=${lang}`, { method: "POST", headers: { "Content-Type": "audio/webm" }, body: audio }, VOICE_TIMEOUT_MS, signal);
      return (await res.json()) as Transcript;
    },

    speak: async (req, signal) => {
      // texto vazio ou longo demais nem sai daqui: a API responderia 400
      const body = parseSpeak(req);
      if (typeof body === "string") throw new ApiRequestError(400, body);
      const res = await call("/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, VOICE_TIMEOUT_MS, signal);
      return res.blob();
    },
  };
}

/** As chamadas da tela. */
export const httpApi: AppApi = createHttpApi(import.meta.env.VITE_API_URL ?? "/api");
