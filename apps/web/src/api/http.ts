import type { Answer, DocumentSummary, Health } from "@app/contract";
import type { AppApi } from "./index";

const BASE = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/$/, "");

/** Tempo máximo de uma chamada. Passou disso, a tela mostra o erro em vez de ficar procurando para sempre. */
export const TIMEOUT_MS = 10_000;

/** Erro de uma chamada à API, com o status e a mensagem que ela mandou (0 quando nem chegou resposta). */
export class ApiRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiRequestError(0, `API did not answer ${path} within ${TIMEOUT_MS / 1000} s`);
  }
  if (!res.ok) {
    // a API manda { statusCode, message }; se vier outra coisa (um 502 do proxy, por exemplo), fica o status
    const message = await res.json().then((e: { message?: unknown }) => e.message, () => undefined);
    throw new ApiRequestError(res.status, typeof message === "string" ? message : `API answered ${res.status} on ${path}`);
  }
  return (await res.json()) as T;
}

/** Chamadas reais. Uma função por rota do contrato. */
export const httpApi: AppApi = {
  getHealth: () => request<Health>("/health"),
  getDocuments: () => request<DocumentSummary[]>("/documents"),
  ask: (req) => request<Answer>("/ask", "POST", req),
};
