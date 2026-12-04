/** Largura a partir da qual a tela vira a mesa (web). Abaixo disso, a conversa (celular e iframe). */
export const DESK_MIN_WIDTH = 900;

export type Layout = "desk" | "chat";

export function layoutFor(width: number): Layout {
  return width >= DESK_MIN_WIDTH ? "desk" : "chat";
}

/** A Lina da mesa mede de 72 a 150 px; com o brilho em volta, o quadro dela ocupa 1,48 vez isso. */
export const DESK_LINA_MAX = 150;
export const DESK_LINA_MIN = 72;
const LINA_BOX = 1.48;

/** Largura da janela a partir da qual a barra das perguntas anteriores fica ao lado da mesa, e não por cima dela. */
export const DESK_WIDE_WIDTH = 1600;

/**
 * O tamanho da Lina da mesa, em px, para a altura que sobra para ela na coluna (a altura da coluna menos o balão,
 * os botões e o cartão do placar). É o que deixa a coluna caber sem a página rolar, com o que estiver nela.
 */
export function deskLinaSize(room: number): number {
  return Math.min(DESK_LINA_MAX, Math.max(DESK_LINA_MIN, Math.floor(room / LINA_BOX)));
}

/** A resposta na mesa encolhe até 72% para caber sem rolar; passando disso, rola dentro da mesa. */
export const DESK_FIT_MIN = 0.72;

/**
 * A maior escala, de 72% a 100%, em que o conteúdo da mesa cabe sem rolar. `fits` aplica a escala e mede: encolher
 * muda as quebras de linha, então a conta não sai de uma medida só, e a busca vai pela metade do intervalo a cada
 * passo. Quando nem em 72% cabe, devolve 72% e a mesa rola.
 */
export function deskFit(fits: (scale: number) => boolean): number {
  if (fits(1)) return 1;
  let low = DESK_FIT_MIN;
  let high = 1;
  for (let i = 0; i < 6 && high - low > 0.011; i++) {
    const middle = Math.round(((low + high) / 2) * 100) / 100;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/** Duração da abertura: 2,5 s; 1,2 s dentro de um iframe (no site de outra pessoa); nada se o sistema pede menos movimento. */
export function splashMs({ embedded, reducedMotion }: { embedded: boolean; reducedMotion: boolean }): number {
  if (reducedMotion) return 0;
  return embedded ? 1200 : 2500;
}
