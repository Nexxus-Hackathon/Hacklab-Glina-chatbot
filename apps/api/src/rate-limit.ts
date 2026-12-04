/**
 * LIMITE DE PERGUNTAS POR IP. Janela deslizante em memória: guarda a hora das perguntas aceitas de cada IP no último
 * minuto e recusa a próxima quando chega no limite. Sem dependência e sem banco; reiniciar a API zera a contagem.
 * O widget pergunta pela mesma rota, então vale o mesmo limite.
 */

/** Menor limite aceito: a demo precisa aguentar o placar e quem avalia testando o chat. */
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

/**
 * LIMITE DAS OUTRAS ROTAS PÚBLICAS. Cada rota que grava ou chama serviço, e o painel do compliance, tem o seu
 * limitador por IP, com o mesmo jeito do de POST /ask (janela de um minuto, a recusada não conta) e o mesmo 429. Os
 * limites vêm do `.env`:
 *
 * - FEEDBACK_RATE_LIMIT: POST /feedback, padrão 60 (um joinha por resposta, e quem muda de ideia);
 * - HANDOFF_RATE_LIMIT: POST /handoff, padrão 20 (pedir uma pessoa é raro);
 * - ITEMS_RATE_LIMIT: POST e PATCH /items, padrão 30;
 * - VOICE_RATE_LIMIT: POST /voice/*, padrão 20 (cada pedido vai custar um serviço de voz);
 * - INSIGHTS_RATE_LIMIT: GET /insights, padrão 60 (o painel lê as contagens de tempos em tempos).
 *
 * Vazio, zero ou inválido: o padrão.
 */
export type LimitedRoute = "feedback" | "handoff" | "items" | "voice" | "insights";

export const ROUTE_LIMIT_DEFAULTS: Record<LimitedRoute, number> = { feedback: 60, handoff: 20, items: 30, voice: 20, insights: 60 };

const ROUTE_LIMIT_ENV: Record<LimitedRoute, string> = {
  feedback: "FEEDBACK_RATE_LIMIT",
  handoff: "HANDOFF_RATE_LIMIT",
  items: "ITEMS_RATE_LIMIT",
  voice: "VOICE_RATE_LIMIT",
  insights: "INSIGHTS_RATE_LIMIT",
};

/** O limite de uma rota a partir do ambiente. */
export function routeLimitFrom(route: LimitedRoute, env: Record<string, string | undefined> = process.env): number {
  const parsed = Number.parseInt(env[ROUTE_LIMIT_ENV[route]] ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : ROUTE_LIMIT_DEFAULTS[route];
}

/** Token dos limites das outras rotas. Sem ele no módulo, cada controller cria os seus, com os limites do ambiente. */
export const ROUTE_LIMITS = Symbol("ROUTE_LIMITS");

export class RouteLimits {
  private readonly limiters: Record<LimitedRoute, RateLimiter>;

  constructor(env: Record<string, string | undefined> = process.env, now: () => number = Date.now) {
    const make = (route: LimitedRoute) => new RateLimiter(routeLimitFrom(route, env), ASK_WINDOW_MS, now);
    this.limiters = { feedback: make("feedback"), handoff: make("handoff"), items: make("items"), voice: make("voice"), insights: make("insights") };
  }

  /** 0 se o pedido pode seguir; senão, em quantos segundos tentar de novo. */
  take(route: LimitedRoute, ip: string): number {
    return this.limiters[route].take(ip);
  }

  limit(route: LimitedRoute): number {
    return this.limiters[route].limit;
  }
}
