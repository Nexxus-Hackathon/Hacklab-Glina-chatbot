/**
 * CIRCUIT BREAKER do serviço de IA. Três falhas em 30 s (sem resposta, prazo estourado, resposta fora do contrato ou
 * `status: "failed"`) fazem a API pular a IA por 30 s e responder pelo motor de regras. Passado esse tempo, a
 * próxima pergunta tenta de novo; um sucesso zera a contagem. Resposta que a conferência recusa não é falha do
 * serviço e não conta.
 */
export interface BreakerConfig {
  failures: number;
  windowMs: number;
  openMs: number;
}

export const BREAKER_DEFAULTS: BreakerConfig = { failures: 3, windowMs: 30_000, openMs: 30_000 };

export class CircuitBreaker {
  private recent: number[] = [];
  private openUntil = 0;

  constructor(
    private readonly config: BreakerConfig = BREAKER_DEFAULTS,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Pode chamar a IA agora. */
  allow(): boolean {
    return this.clock() >= this.openUntil;
  }

  /** Está pulando a IA. */
  get open(): boolean {
    return !this.allow();
  }

  success(): void {
    this.recent = [];
  }

  failure(): void {
    const now = this.clock();
    this.recent = this.recent.filter((time) => now - time < this.config.windowMs);
    this.recent.push(now);
    if (this.recent.length >= this.config.failures) {
      this.openUntil = now + this.config.openMs;
      this.recent = [];
    }
  }
}
