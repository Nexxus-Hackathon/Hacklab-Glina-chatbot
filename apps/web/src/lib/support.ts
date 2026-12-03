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

/** Os votos com o de uma resposta trocado; `undefined` apaga o voto. */
export function withVote(votes: Record<string, FeedbackValue>, id: string, value: FeedbackValue | undefined): Record<string, FeedbackValue> {
  const next = { ...votes };
  if (value === undefined) delete next[id];
  else next[id] = value;
  return next;
}

/**
 * O joinha de uma resposta: o que a tela mostra, o último voto que a API confirmou, o que está indo para ela e o que
 * espera a vez. Vai um pedido por vez: assim a API nunca recebe dois votos fora de ordem, e uma falha volta sempre
 * ao último voto confirmado, nunca a um que ela não registrou.
 */
export interface VoteState {
  shown?: FeedbackValue;
  confirmed?: FeedbackValue;
  sending?: FeedbackValue;
  queued?: FeedbackValue;
}

export type VoteEvent = { type: "tap"; value: FeedbackValue } | { type: "ok" } | { type: "fail" };

/** O próximo estado do joinha e o voto a mandar agora para a API, se houver. */
export function voteStep(state: VoteState, event: VoteEvent): { state: VoteState; send?: FeedbackValue } {
  if (event.type === "tap") {
    if (state.shown === event.value) return { state };
    // já tem um pedido indo: este espera a vez, e o mais novo ganha
    if (state.sending !== undefined) return { state: { ...state, shown: event.value, queued: event.value } };
    if (event.value === state.confirmed) return { state: { ...state, shown: event.value } };
    return { state: { ...state, shown: event.value, sending: event.value }, send: event.value };
  }
  const confirmed = event.type === "ok" ? state.sending : state.confirmed;
  const next: VoteState = { confirmed };
  const wanted = state.queued;
  if (wanted !== undefined && wanted !== confirmed) return { state: { ...next, shown: wanted, sending: wanted }, send: wanted };
  // nada esperando a vez, ou o que espera já está confirmado: a tela mostra o que a API tem
  return { state: { ...next, shown: wanted ?? confirmed } };
}

/** O selo de uma resposta "não sei": "Encaminhado a uma pessoa" só com o atendimento registrado. */
export function abstainedBadge(handoff: HandoffState): "handedOff" | "noSource" {
  return handoff.status === "done" ? "handedOff" : "noSource";
}
