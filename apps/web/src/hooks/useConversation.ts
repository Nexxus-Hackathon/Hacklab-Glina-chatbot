import { useCallback, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { Answer, AnswerKind, FeedbackValue } from "@app/contract";
import { api } from "../api";
import { rateLimitWait } from "../lib/limit";
import { refusedCount } from "../lib/lina";
import { handoffState, voteStep, withVote } from "../lib/support";
import type { HandoffState, VoteEvent, VoteState } from "../lib/support";
import type { Phase } from "../lib/lina";

/** Uma pergunta e o que aconteceu com ela. */
export interface Turn {
  id: string;
  question: string;
  status: "pending" | "done" | "error";
  answer?: Answer;
  /** O erro foi o limite da API (429): a tela pede para esperar um pouco, em vez de dizer que algo quebrou. */
  limited?: boolean;
}

export type Mode = "normal" | "trick";

let localId = 0;
const nextId = () => `t${++localId}`;

/** O que está na mesa para uma pergunta: procurando, erro ou o tipo da resposta. */
export function phaseOf(turn: Turn | undefined): Phase {
  if (!turn) return "idle";
  if (turn.status === "pending") return "searching";
  if (turn.status === "error") return "error";
  return turn.answer?.kind ?? "idle";
}

export const kindsOf = (turns: Turn[]): (AnswerKind | undefined)[] => turns.map((turn) => turn.answer?.kind);

/**
 * A CONVERSA. Guarda as perguntas da visita (recarregar a página zera), manda cada uma para a API e lembra qual
 * resposta está no topo da mesa, o joinha e o pedido de atendimento, que também vão para a API. Uma pergunta por vez:
 * enquanto a Lina procura, um novo envio é ignorado.
 */
export function useConversation() {
  const [mode, setMode] = useState<Mode>("normal");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, FeedbackValue>>({});
  const [handoffs, setHandoffs] = useState<Record<string, HandoffState>>({});
  // O joinha de cada resposta, com o que está indo para a API e o que espera a vez (lib/support.ts). Fica num ref
  // porque a resposta da API chega depois, e precisa do estado de agora, não do da tela em que o voto saiu.
  const votes = useRef<Record<string, VoteState>>({});
  // Troca de modo no meio de uma busca: a resposta que chegar depois é de uma conversa que não existe mais
  const generation = useRef(0);
  const ask = useMutation({ mutationFn: api.ask });
  // mutateAsync, e não mutate: cada voto e cada pedido de atendimento precisa do próprio resultado, mesmo em paralelo
  const vote = useMutation({ mutationFn: api.feedback });
  const callHuman = useMutation({ mutationFn: api.handoff });

  const pending = turns.some((turn) => turn.status === "pending");

  const run = useCallback(
    (question: string, id: string) => {
      const gen = generation.current;
      const settle = (patch: Partial<Turn>) => {
        if (gen === generation.current) setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)));
      };
      ask.mutate(
        { question },
        { onSuccess: (answer) => settle({ status: "done", answer }), onError: (error) => settle({ status: "error", limited: rateLimitWait(error) !== null }) },
      );
    },
    [ask],
  );

  /** Manda uma pergunta. Devolve false se não mandou (vazia ou outra ainda em busca). */
  const send = useCallback(
    (raw: string): boolean => {
      const question = raw.trim();
      if (!question || pending) return false;
      const id = nextId();
      setTurns((all) => [...all, { id, question, status: "pending" }]);
      setSelectedId(id);
      run(question, id);
      return true;
    },
    [pending, run],
  );

  /** Manda de novo uma pergunta que deu erro, no mesmo lugar da conversa. */
  const retry = useCallback(
    (id: string) => {
      const turn = turns.find((t) => t.id === id);
      if (!turn || pending) return;
      setTurns((all) => all.map((t) => (t.id === id ? { id, question: t.question, status: "pending" } : t)));
      setSelectedId(id);
      run(turn.question, id);
    },
    [turns, pending, run],
  );

  /** Recomeça a conversa no modo pedido. */
  const restart = useCallback(
    (next: Mode) => {
      generation.current += 1;
      ask.reset();
      setMode(next);
      setTurns([]);
      setSelectedId(null);
      votes.current = {};
      setFeedback({});
      setHandoffs({});
    },
    [ask],
  );

  /** Um passo do joinha de uma resposta: atualiza a tela e manda para a API o voto da vez, se houver. */
  const stepVote = useCallback(
    function step(id: string, answerId: string, event: VoteEvent, gen: number) {
      if (gen !== generation.current) return;
      const { state, send } = voteStep(votes.current[id] ?? {}, event);
      votes.current = { ...votes.current, [id]: state };
      setFeedback((all) => withVote(all, id, state.shown));
      if (send === undefined) return;
      vote.mutateAsync({ answerId, value: send }).then(
        () => step(id, answerId, { type: "ok" }, gen),
        () => step(id, answerId, { type: "fail" }, gen),
      );
    },
    [vote],
  );

  /** O joinha: marca na hora e manda para a API. Se ela não registrar, volta ao último voto que ela confirmou. */
  const rate = useCallback(
    (id: string, value: FeedbackValue) => {
      const answer = turns.find((turn) => turn.id === id)?.answer;
      if (answer) stepVote(id, answer.id, { type: "tap", value }, generation.current);
    },
    [turns, stepVote],
  );

  /** "Falar com uma pessoa": chamando, até a API devolver o protocolo ou falhar (aí dá para tentar de novo). */
  const handOff = useCallback(
    (id: string) => {
      const answer = turns.find((turn) => turn.id === id)?.answer;
      if (!answer) return;
      const state = handoffState(handoffs[id], answer);
      if (state.status === "pending" || state.status === "done") return;
      const gen = generation.current;
      const settle = (next: HandoffState) => {
        if (gen === generation.current) setHandoffs((all) => ({ ...all, [id]: next }));
      };
      settle({ status: "pending" });
      callHuman
        .mutateAsync({ answerId: answer.id, question: answer.question })
        .then((handoff) => settle({ status: "done", protocol: handoff.protocol }))
        .catch(() => settle({ status: "error" }));
    },
    [turns, handoffs, callHuman],
  );

  /** O atendimento de uma resposta, já contando o encaminhamento que a API fez no "não sei". */
  const handoffOf = useCallback((id: string) => handoffState(handoffs[id], turns.find((turn) => turn.id === id)?.answer), [handoffs, turns]);

  const selected = turns.find((turn) => turn.id === selectedId) ?? turns[turns.length - 1];

  return {
    mode,
    trick: mode === "trick",
    turns,
    pending,
    selected,
    score: refusedCount(kindsOf(turns)),
    feedback,
    send,
    retry,
    restart,
    select: setSelectedId,
    rate,
    handOff,
    handoffOf,
  };
}

export type Conversation = ReturnType<typeof useConversation>;
