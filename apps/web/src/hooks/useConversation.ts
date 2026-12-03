import { useCallback, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { Answer, AnswerKind } from "@app/contract";
import { api } from "../api";
import { rateLimitWait } from "../lib/limit";
import { refusedCount } from "../lib/lina";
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
 * resposta está no topo da mesa, o joinha e o pedido de atendimento. Uma pergunta por vez: enquanto a Lina procura,
 * um novo envio é ignorado.
 */
export function useConversation() {
  const [mode, setMode] = useState<Mode>("normal");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, "up" | "down">>({});
  const [handedOff, setHandedOff] = useState<Record<string, true>>({});
  // Troca de modo no meio de uma busca: a resposta que chegar depois é de uma conversa que não existe mais
  const generation = useRef(0);
  const ask = useMutation({ mutationFn: api.ask });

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
      setFeedback({});
      setHandedOff({});
    },
    [ask],
  );

  const selected = turns.find((turn) => turn.id === selectedId) ?? turns[turns.length - 1];

  return {
    mode,
    trick: mode === "trick",
    turns,
    pending,
    selected,
    score: refusedCount(kindsOf(turns)),
    feedback,
    handedOff,
    send,
    retry,
    restart,
    select: setSelectedId,
    rate: (id: string, value: "up" | "down") => setFeedback((all) => ({ ...all, [id]: value })),
    handOff: (id: string) => setHandedOff((all) => ({ ...all, [id]: true })),
  };
}

export type Conversation = ReturnType<typeof useConversation>;
