import { answerQuestion } from "./engine/answer";
import type { Answer, Item } from "./types";

/** Itens do mais novo para o mais antigo: a ordem em que a API e o exemplo devolvem a lista. */
export function newestFirst(items: Item[]): Item[] {
  return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

let sequence = 0;

/**
 * A resposta que o exemplo do navegador dá para uma pergunta, no formato de POST /ask. Usa o mesmo motor da API
 * (engine/answer.ts): só o id muda.
 */
export function exampleAnswer(question: string, now: Date = new Date()): Answer {
  sequence += 1;
  return answerQuestion(question, { id: `exemplo-${now.getTime().toString(36)}-${sequence}`, now });
}
