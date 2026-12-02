/** Espera quando a API manda 429 sem dizer quanto tempo. */
export const RATE_LIMIT_DEFAULT_MS = 5_000;
/** Espera máxima: a janela do limite da API é de um minuto. */
export const RATE_LIMIT_MAX_MS = 60_000;

/**
 * A API respondeu 429 (perguntas demais do mesmo IP no último minuto)? Devolve quantos milissegundos esperar antes de
 * perguntar de novo, ou null se o erro é outro. Lê o erro pelo formato (`status`, `retryAfter`), sem depender do
 * cliente http.
 */
export function rateLimitWait(error: unknown): number | null {
  if (typeof error !== "object" || error === null || !("status" in error) || error.status !== 429) return null;
  const seconds = "retryAfter" in error && typeof error.retryAfter === "number" ? error.retryAfter : undefined;
  if (seconds === undefined || !(seconds > 0)) return RATE_LIMIT_DEFAULT_MS;
  return Math.min(seconds * 1000, RATE_LIMIT_MAX_MS);
}
