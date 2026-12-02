import type { GabaritoScore } from "@app/contract";
import type { GabaritoStatus } from "./lina";

/** Quantas perguntas do gabarito vão para a Lina ao mesmo tempo: rápido o bastante, e ainda dá para ver o placar subir. */
export const GABARITO_PARALLEL = 3;

/** Quantas vezes uma pergunta do placar espera e tenta de novo quando a API diz que foram perguntas demais (429). */
export const GABARITO_LIMIT_RETRIES = 3;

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
