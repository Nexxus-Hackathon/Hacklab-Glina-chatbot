/**
 * LIMITE DE PERGUNTAS POR IP. Janela deslizante em memória: guarda a hora das perguntas aceitas de cada IP no último
 * minuto e recusa a próxima quando chega no limite. Sem dependência e sem banco; reiniciar a API zera a contagem.
 * O widget pergunta pela mesma rota, então vale o mesmo limite.
 */

/** Menor limite aceito: a demo precisa aguentar o placar (30 perguntas) e quem avalia testando o chat. */
export const ASK_LIMIT_MIN = 30;

/** Uma janela de um minuto. */
export const ASK_WINDOW_MS = 60_000;

/** O limite que vem do `.env` (ASK_RATE_LIMIT), nunca abaixo do mínimo. Vazio ou inválido: o mínimo. */
export function askLimitFrom(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? Math.max(parsed, ASK_LIMIT_MIN) : ASK_LIMIT_MIN;
}

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep: number;

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {
    this.lastSweep = now();
  }

  /** Quantos IPs têm pergunta dentro da janela. */
  get size(): number {
    return this.hits.size;
  }

  /**
   * Registra uma pergunta de `key`. Devolve 0 se ela pode seguir, ou em quantos segundos a mais antiga sai da janela.
   * A pergunta recusada não entra na conta: quem insiste não fica preso para sempre.
   */
  take(key: string): number {
    const now = this.now();
    this.sweep(now);
    const recent = (this.hits.get(key) ?? []).filter((at) => at > now - this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return Math.max(1, Math.ceil((recent[0] + this.windowMs - now) / 1000));
    }
    recent.push(now);
    this.hits.set(key, recent);
    return 0;
  }

  /** Uma vez por janela, esquece os IPs que pararam de perguntar, para o mapa não crescer sem fim. */
  private sweep(now: number): void {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    for (const [key, times] of this.hits) {
      if (times.every((at) => at <= now - this.windowMs)) this.hits.delete(key);
    }
  }
}
