import type { Answer, FeedbackValue } from "@app/contract";

/**
 * O JOINHA E O ATENDIMENTO NA TELA. Funções puras: o estado do "Falar com uma pessoa" de uma resposta e o que o
 * botão diz, e o voto de cada resposta, que volta a como estava se a API não registrar.
 */

/** O "Falar com uma pessoa" de uma resposta: ainda não pedido, chamando, avisado (com protocolo) ou falhou. */
export type HandoffState = { status: "idle" } | { status: "pending" } | { status: "done"; protocol: string } | { status: "error" };

/** O estado do atendimento de uma resposta. O "não sei" que a API já encaminhou chega com o protocolo na resposta. */
export function handoffState(local: HandoffState | undefined, answer: Pick<Answer, "handoff"> | undefined): HandoffState {
  if (answer?.handoff) return { status: "done", protocol: answer.handoff.protocol };
  return local ?? { status: "idle" };
}

/** O que o botão diz e se aceita toque: só se pede de novo depois de uma falha. */
export function humanButton(state: HandoffState): { label: "human" | "calling" | "sent" | "retry"; disabled: boolean } {
  switch (state.status) {
    case "pending":
      return { label: "calling", disabled: true };
    case "done":
      return { label: "sent", disabled: true };
    case "error":
      return { label: "retry", disabled: false };
    default:
      return { label: "human", disabled: false };
  }
}

/** Os votos com o de uma resposta trocado; `undefined` apaga o voto (a API não registrou o primeiro). */
export function withVote(votes: Record<string, FeedbackValue>, id: string, value: FeedbackValue | undefined): Record<string, FeedbackValue> {
  const next = { ...votes };
  if (value === undefined) delete next[id];
  else next[id] = value;
  return next;
}

/**
 * O voto depois que a API respondeu com erro: volta ao anterior, a menos que a pessoa já tenha votado de novo
 * (aí vale o voto mais novo, que tem o próprio pedido).
 */
export function revertVote(votes: Record<string, FeedbackValue>, id: string, failed: FeedbackValue, previous: FeedbackValue | undefined): Record<string, FeedbackValue> {
  return votes[id] === failed ? withVote(votes, id, previous) : votes;
}
