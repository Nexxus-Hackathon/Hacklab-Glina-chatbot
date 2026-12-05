/** Uma conversa: as perguntas feitas em sequência, na ordem em que foram feitas. */
export interface Thread<T> {
  id: string;
  turns: T[];
}

/** Onde a visita está: a conversa aberta e a pergunta que está na mesa (nenhuma, em conversa que ainda não começou). */
export interface Place {
  thread: string;
  turn: string | null;
}

/**
 * As conversas da visita, da mais nova para a mais antiga. A ordem é a da primeira pergunta de cada uma: perguntar de
 * novo numa conversa antiga não muda o lugar dela na lista. A conversa aberta entra mesmo sem pergunta nenhuma.
 */
export function threadsOf<T extends { thread: string }>(turns: T[], open?: string): Thread<T>[] {
  const byId = new Map<string, T[]>();
  for (const turn of turns) {
    const list = byId.get(turn.thread);
    if (list) list.push(turn);
    else byId.set(turn.thread, [turn]);
  }
  if (open !== undefined && !byId.has(open)) byId.set(open, []);
  return [...byId].map(([id, list]) => ({ id, turns: list })).reverse();
}

/** Abrir uma resposta: ela vai para a mesa e a conversa dela passa a ser a aberta, onde entra a próxima pergunta. */
export function placeOf<T extends { id: string; thread: string }>(turns: T[], id: string): Place | null {
  const turn = turns.find((candidate) => candidate.id === id);
  return turn ? { thread: turn.thread, turn: id } : null;
}

/** "Nova conversa": a mesa fica vazia. Só cria outra conversa se a aberta já tem pergunta. */
export function freshPlace<T extends { thread: string }>(turns: T[], open: string, next: () => string): Place {
  return { thread: turns.some((turn) => turn.thread === open) ? next() : open, turn: null };
}

/** A pergunta vizinha dentro da conversa: a anterior (-1) ou a seguinte (1). */
export function neighbor<T extends { id: string }>(turns: T[], id: string | undefined, step: -1 | 1): T | undefined {
  const at = turns.findIndex((turn) => turn.id === id);
  return at < 0 ? undefined : turns[at + step];
}

/** O modo de uma conversa: a que tem pergunta feita no "Tente me enganar" é de tentativas; sem pergunta ainda, normal. */
export function modeOf<T extends { thread: string; trick?: boolean }>(turns: T[], thread: string): "normal" | "trick" {
  return turns.some((turn) => turn.thread === thread && turn.trick) ? "trick" : "normal";
}

/** O placar do "Tente me enganar": quantas recusas há na conversa aberta. Recusa de outra conversa não entra. */
export function refusedIn<T extends { thread: string; answer?: { kind: string } }>(turns: T[], thread: string): number {
  return turns.filter((turn) => turn.thread === thread && turn.answer?.kind === "refused").length;
}
