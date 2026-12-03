import { performance } from "node:perf_hooks";

/**
 * CIRCUIT BREAKER do serviço de IA. Três falhas de infraestrutura em 30 s (erro de rede, HTTP 5xx ou prazo estourado
 * na primeira chamada) fazem a API pular a IA por 30 s e responder pelo motor de regras. Passado esse tempo, uma
 * única pergunta passa como sonda: deu certo, fecha; falhou, abre de novo na hora. Resposta da IA recusada pela
 * conferência, fora do contrato, `status: "failed"`, HTTP 4xx e prazo estourado na nova tentativa não são falha do
 * serviço e não contam. O relógio é monotônico (performance.now): acerto do relógio do sistema não abre nem fecha.
 */
export interface BreakerConfig {
  failures: number;
  windowMs: number;
  openMs: number;
}

export const BREAKER_DEFAULTS: BreakerConfig = { failures: 3, windowMs: 30_000, openMs: 30_000 };

export type BreakerState = "closed" | "open" | "half-open";

export class CircuitBreaker {
  private recent: number[] = [];
  private openUntil = 0;
  private opened = false;
  /** Uma sonda em andamento no meio-aberto: as outras perguntas esperam o resultado dela. */
  private probing = false;

  constructor(
    private readonly config: BreakerConfig = BREAKER_DEFAULTS,
    private readonly clock: () => number = () => performance.now(),
  ) {}

  get state(): BreakerState {
    if (!this.opened) return "closed";
    return this.clock() >= this.openUntil ? "half-open" : "open";
  }

  /** Está pulando a IA agora (aberto, ou meio-aberto com a sonda já em andamento). */
  get open(): boolean {
    const state = this.state;
    return state === "open" || (state === "half-open" && this.probing);
  }

  /** Pode chamar a IA agora. No meio-aberto, só a primeira pergunta passa, como sonda. */
  allow(): boolean {
    const state = this.state;
    if (state === "closed") return true;
    if (state === "open" || this.probing) return false;
    this.probing = true;
    return true;
  }

  /** O serviço respondeu (mesmo que a resposta seja recusada depois): fecha. */
  success(): void {
    this.opened = false;
    this.probing = false;
    this.recent = [];
  }

  /** A chamada terminou sem dizer nada sobre a saúde do serviço (prazo da nova tentativa): libera a sonda. */
  release(): void {
    this.probing = false;
  }

  /** Falha de infraestrutura. Na sonda, reabre na hora. */
  failure(): void {
    const now = this.clock();
    if (this.opened) {
      this.trip(now);
      return;
    }
    this.recent = this.recent.filter((time) => now - time < this.config.windowMs);
    this.recent.push(now);
    if (this.recent.length >= this.config.failures) this.trip(now);
  }

  private trip(now: number): void {
    this.opened = true;
    this.openUntil = now + this.config.openMs;
    this.probing = false;
    this.recent = [];
  }
}
