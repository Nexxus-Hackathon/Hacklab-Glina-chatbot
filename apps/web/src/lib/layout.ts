/** Largura a partir da qual a tela vira a mesa (web). Abaixo disso, a conversa (celular e iframe). */
export const DESK_MIN_WIDTH = 900;

export type Layout = "desk" | "chat";

export function layoutFor(width: number): Layout {
  return width >= DESK_MIN_WIDTH ? "desk" : "chat";
}

/** Duração da abertura: 2,5 s; 1,2 s dentro de um iframe (no site de outra pessoa); nada se o sistema pede menos movimento. */
export function splashMs({ embedded, reducedMotion }: { embedded: boolean; reducedMotion: boolean }): number {
  if (reducedMotion) return 0;
  return embedded ? 1200 : 2500;
}
