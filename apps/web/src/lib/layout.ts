/** Largura a partir da qual a tela vira a mesa (web). Abaixo disso, a conversa (celular e iframe). */
export const DESK_MIN_WIDTH = 900;

export type Layout = "desk" | "chat";

export function layoutFor(width: number): Layout {
  return width >= DESK_MIN_WIDTH ? "desk" : "chat";
}

/**
 * A Lina da mesa mede de 72 a 150 px, e até 176 px em janela larga (1600 px ou mais); com o brilho em volta, o
 * quadro dela ocupa 1,48 vez isso, e 176 px é o que cabe na largura da coluna com folga.
 */
export const DESK_LINA_MAX = 150;
export const DESK_LINA_WIDE_MAX = 176;
export const DESK_LINA_MIN = 72;
export const DESK_WIDE_WIDTH = 1600;
const LINA_BOX = 1.48;

export function deskLinaMax(windowWidth: number): number {
  return windowWidth >= DESK_WIDE_WIDTH ? DESK_LINA_WIDE_MAX : DESK_LINA_MAX;
}

/**
 * O tamanho da Lina da mesa, em px, para a altura que sobra para ela na coluna (a altura da coluna menos o balão,
 * os botões e o cartão do placar). É o que deixa a coluna caber sem a página rolar, com o que estiver nela.
 */
export function deskLinaSize(room: number, max = DESK_LINA_MAX): number {
  return Math.min(max, Math.max(DESK_LINA_MIN, Math.floor(room / LINA_BOX)));
}

/** A resposta na mesa encolhe até 72% para caber sem rolar; passando disso, rola dentro da mesa. */
export const DESK_FIT_MIN = 0.72;
/** Em mesa larga a resposta cresce até 145%, para não sobrar madeira vazia em volta dela. */
export const DESK_FIT_MAX = 1.45;
const DESK_FIT_WIDTH = 1000;

/** Até quanto a resposta pode crescer numa mesa com essa largura: nada até 1000 px, e daí na proporção, até 145%. */
export function deskFitMax(deskWidth: number): number {
  return Math.min(DESK_FIT_MAX, Math.max(1, Math.floor((deskWidth / DESK_FIT_WIDTH) * 100) / 100));
}

/**
 * A maior escala, de 72% a `max`, em que o conteúdo da mesa cabe sem rolar. `fits` aplica a escala e mede: mudar a
 * escala muda as quebras de linha, então a conta não sai de uma medida só, e a busca vai pela metade do intervalo a
 * cada passo. Quando nem em 72% cabe, devolve 72% e a mesa rola.
 */
export function deskFit(fits: (scale: number) => boolean, max = 1): number {
  let low = DESK_FIT_MIN;
  let high = 1;
  if (fits(1)) {
    if (max <= 1) return 1;
    if (fits(max)) return max;
    low = 1;
    high = max;
  }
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
