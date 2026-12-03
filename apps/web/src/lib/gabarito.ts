import type { GabaritoScore } from "@app/contract";
import { rateLimitWait } from "./limit";
import type { GabaritoStatus } from "./lina";

/** Quantas perguntas do gabarito vão para a Lina ao mesmo tempo: rápido o bastante, e ainda dá para ver o placar subir. */
export const GABARITO_PARALLEL = 3;

/**
 * Quanto tempo, somando as esperas, uma pergunta do placar aguenta o limite da API (429) antes de contar como erro.
 * Folga para quem acabou de usar o chat: as perguntas do minuto anterior saem da janela uma a uma.
 */
export const GABARITO_LIMIT_BUDGET_MS = 180_000;

/** A rodada do placar foi parada ou recomeçada enquanto a pergunta esperava. */
export class GabaritoStopped extends Error {
  constructor() {
    super("Gabarito round stopped");
  }
}

/**
 * Faz a pergunta; se a API responder 429, espera o tempo que ela pediu e pergunta de novo, enquanto a rodada for a
 * mesma e as esperas somadas couberem em `budgetMs`. Rodada parada durante a espera não manda mais nada. Outro erro
 * sobe na hora.
 */
export async function askUntilAllowed<T>(
  ask: () => Promise<T>,
  opts: { sleep: (ms: number) => Promise<void>; isCurrent: () => boolean; budgetMs: number; onWait?: (waiting: boolean) => void },
): Promise<T> {
  let waited = 0;
  for (;;) {
    if (!opts.isCurrent()) throw new GabaritoStopped();
    try {
      return await ask();
    } catch (error) {
      const wait = rateLimitWait(error);
      if (wait === null || waited + wait > opts.budgetMs) throw error;
      waited += wait;
      opts.onWait?.(true);
      await opts.sleep(wait);
      if (opts.isCurrent()) opts.onWait?.(false);
    }
  }
}

/** Divide a lista em grupos de `size`, na ordem. */
export function chunk<T>(items: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size));
  return groups;
}

/** Quantas perguntas acertaram, somando os três tipos. */
export function okCount(score: GabaritoScore): number {
  return score.answered.ok + score.abstained.ok + score.refused.ok;
}

/**
 * Em que pé está o placar: rodando; terminado sem erro e sem regra inventada (a Lina comemora); terminado com
 * erro (ela fica em dúvida). Null antes de rodar ou se a rodada foi interrompida no meio.
 */
export function gabaritoStatus(running: boolean, done: number, total: number, score: GabaritoScore): GabaritoStatus | null {
  if (running) return "running";
  if (total === 0 || done < total) return null;
  return okCount(score) === total && score.invented === 0 ? "perfect" : "misses";
}
