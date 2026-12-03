/** Largura a partir da qual a tela vira a mesa (web). Abaixo disso, a conversa (celular e iframe). */
export const DESK_MIN_WIDTH = 900;

export type Layout = "desk" | "chat";

export function layoutFor(width: number): Layout {
  return width >= DESK_MIN_WIDTH ? "desk" : "chat";
}

/**
 * O tamanho da Lina da mesa, em px, pela altura da janela: 150 a partir de 760 px de altura, encolhendo junto com a
 * janela até 96. É o que deixa a coluna dela caber sem a página rolar.
 */
export function deskLinaSize(height: number): number {
  return Math.round(Math.min(150, Math.max(96, 150 - (760 - height) * 0.5)));
}

/** Duração da abertura: 2,5 s; 1,2 s dentro de um iframe (no site de outra pessoa); nada se o sistema pede menos movimento. */
export function splashMs({ embedded, reducedMotion }: { embedded: boolean; reducedMotion: boolean }): number {
  if (reducedMotion) return 0;
  return embedded ? 1200 : 2500;
}
