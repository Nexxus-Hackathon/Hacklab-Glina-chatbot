import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { Answer, AnswerKind, FeedbackValue } from "@app/contract";
import { api } from "../api";
import { rateLimitWait } from "../lib/limit";
import { handoffState, voteStep, withVote } from "../lib/support";
import { freshPlace, modeOf, placeOf, refusedIn } from "../lib/threads";
import { highestCounter, keepBase, loadVisit, saveVisit } from "../lib/visit";
import type { VisitState } from "../lib/visit";
import type { Place } from "../lib/threads";
import type { HandoffState, VoteEvent, VoteState } from "../lib/support";
import type { Phase } from "../lib/lina";

/** Uma pergunta e o que aconteceu com ela. */
export interface Turn {
  id: string;
  /** A conversa de que a pergunta faz parte. */
  thread: string;
  question: string;
  status: "pending" | "done" | "error";
  answer?: Answer;
  /** O erro foi o limite da API (429): a tela pede para esperar um pouco, em vez de dizer que algo quebrou. */
  limited?: boolean;
  /** Feita no modo "Tente me enganar": a conversa dela abre nesse modo. */
  trick?: boolean;
}

export type Mode = "normal" | "trick";

let localId = 0;
const nextId = () => `t${++localId}`;
let localThread = 0;
const nextThread = () => `c${++localThread}`;

/** Lê o que ficou guardado da visita anterior e põe os contadores de id depois do maior id guardado. */
function restoreVisit(): VisitState | null {
  const visit = loadVisit(new Date());
  if (visit) {
    localId = Math.max(localId, highestCounter(visit.turns.map((turn) => turn.id), "t"));
    localThread = Math.max(localThread, highestCounter([...visit.turns.map((turn) => turn.thread), visit.place.thread], "c"));
  }
  return visit;
}

/** O joinha guardado conta como confirmado pela API: tocar no mesmo não manda de novo, e no outro manda a troca. */
function confirmedVotes(feedback: Record<string, FeedbackValue> | undefined): Record<string, VoteState> {
  return Object.fromEntries(Object.entries(feedback ?? {}).map(([id, value]) => [id, { shown: value, confirmed: value }]));
}

/** O que está na mesa para uma pergunta: procurando, erro ou o tipo da resposta. */
export function phaseOf(turn: Turn | undefined): Phase {
  if (!turn) return "idle";
  if (turn.status === "pending") return "searching";
  if (turn.status === "error") return "error";
  return turn.answer?.kind ?? "idle";
}

export const kindsOf = (turns: Turn[]): (AnswerKind | undefined)[] => turns.map((turn) => turn.answer?.kind);

/**
 * AS CONVERSAS DA VISITA. Cada pergunta entra na conversa aberta e vai para a API, e a resposta dela fica na mesa.
 * Abrir uma resposta antiga abre a conversa dela, onde entra a pergunta seguinte, e "Nova conversa" começa outra.
 * Guarda também o joinha e o pedido de atendimento, que vão para a API. Uma pergunta por vez: enquanto a Lina
 * procura, um novo envio é ignorado. Tudo fica guardado no navegador (lib/visit.ts) e volta ao atualizar a página;
 * "Apagar conversas" (`clear`) apaga da tela e do navegador. O modo ("Tente me enganar" ou normal) é o da conversa
 * aberta: trocar de modo (`setMode`) começa uma conversa no outro modo e deixa as anteriores na lista.
 */
export function useConversation() {
  // o que ficou da visita anterior, lido uma vez, antes dos estados que começam dele
  const [restored] = useState(restoreVisit);
  const [turns, setTurns] = useState<Turn[]>(() => restored?.turns ?? []);
  const [mode, setModeState] = useState<Mode>(() => (restored ? modeOf(restored.turns, restored.place.thread) : "normal"));
  // a conversa aberta, onde entra a próxima pergunta, e a resposta que está na mesa
  const [place, setPlace] = useState<Place>(() => restored?.place ?? { thread: nextThread(), turn: null });
  const [feedback, setFeedback] = useState<Record<string, FeedbackValue>>(() => restored?.feedback ?? {});
  const [handoffs, setHandoffs] = useState<Record<string, HandoffState>>(() => restored?.handoffs ?? {});
  // O joinha de cada resposta, com o que está indo para a API e o que espera a vez (lib/support.ts). Fica num ref
  // porque a resposta da API chega depois, e precisa do estado de agora, não do da tela em que o voto saiu.
  const votes = useRef<Record<string, VoteState>>(confirmedVotes(restored?.feedback));
  // cada mudança vai para o navegador; sem pergunta nenhuma, o que estava guardado sai
  useEffect(() => {
    saveVisit({ turns, place, feedback, handoffs }, new Date());
  }, [turns, place, feedback, handoffs]);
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
      // resposta de outra versão da base: as respondidas com a base antiga saem (lib/visit.ts, keepBase)
      const settle = (patch: Partial<Turn>, baseVersion?: string) => {
        if (gen === generation.current) setTurns((all) => keepBase(all.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)), baseVersion));
      };
      ask.mutate(
        { question },
        { onSuccess: (answer) => settle({ status: "done", answer }, answer.meta?.baseVersion), onError: (error) => settle({ status: "error", limited: rateLimitWait(error) !== null }) },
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
      setTurns((all) => [...all, { id, thread: place.thread, question, status: "pending", ...(mode === "trick" ? { trick: true } : {}) }]);
      setPlace({ thread: place.thread, turn: id });
      run(question, id);
      return true;
    },
    [pending, run, place.thread, mode],
  );

  /** Manda de novo uma pergunta que deu erro, no mesmo lugar da conversa. */
  const retry = useCallback(
    (id: string) => {
      const turn = turns.find((t) => t.id === id);
      if (!turn || pending) return;
      setTurns((all) => all.map((t) => (t.id === id ? { id, thread: t.thread, question: t.question, status: "pending", ...(t.trick ? { trick: true } : {}) } : t)));
      setPlace({ thread: turn.thread, turn: id });
      run(turn.question, id);
    },
    [turns, pending, run],
  );

  /** "Apagar conversas": as conversas da visita saem todas, da tela e do navegador; o modo continua o mesmo. */
  const clear = useCallback(() => {
    generation.current += 1;
    ask.reset();
    setTurns([]);
    setPlace({ thread: nextThread(), turn: null });
    votes.current = {};
    setFeedback({});
    setHandoffs({});
  }, [ask]);

  /** Entra ou sai do "Tente me enganar": começa uma conversa no outro modo, e as anteriores continuam na lista. */
  const setMode = useCallback(
    (next: Mode) => {
      if (next === mode) return;
      setModeState(next);
      setPlace(freshPlace(turns, place.thread, nextThread));
    },
    [mode, turns, place.thread],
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

  /** Traz uma resposta para a mesa e abre a conversa dela, no modo dela: a próxima pergunta entra nessa conversa. */
  const select = useCallback(
    (id: string) => {
      const to = placeOf(turns, id);
      if (!to) return;
      setPlace(to);
      setModeState(modeOf(turns, to.thread));
    },
    [turns],
  );

  /** Começa uma conversa nova: a mesa fica vazia, e as outras conversas continuam na lista. */
  const newThread = useCallback(() => setPlace(freshPlace(turns, place.thread, nextThread)), [turns, place.thread]);

  const selected = turns.find((turn) => turn.id === place.turn);

  return {
    mode,
    trick: mode === "trick",
    turns,
    thread: place.thread,
    pending,
    selected,
    // o placar do "Tente me enganar": só a conversa aberta
    score: refusedIn(turns, place.thread),
    feedback,
    send,
    retry,
    setMode,
    clear,
    select,
    newThread,
    rate,
    handOff,
    handoffOf,
  };
}

export type Conversation = ReturnType<typeof useConversation>;
