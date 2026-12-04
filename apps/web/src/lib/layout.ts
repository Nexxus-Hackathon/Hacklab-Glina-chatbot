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

/** Um trecho vertical da tela: do alto ao pé de uma resposta, ou da mesa. */
export interface Span {
  top: number;
  bottom: number;
}

/**
 * Na mesa, as respostas da conversa ficam uma embaixo da outra e a mesa rola de uma para a outra. Está "na mesa" a
 * que cobre o meio dela. Devolve a posição na lista, ou -1 se nenhuma cobre.
 */
export function pageAt(pages: Span[], desk: Span): number {
  const middle = (desk.top + desk.bottom) / 2;
  return pages.findIndex((page) => page.top <= middle && page.bottom > middle);
}

/** Giro da roda menor que isso (em px) é toque leve: não passa de resposta. */
const WHEEL_MIN = 8;

/**
 * O que um giro da roda faz na rolagem da mesa: passa para a resposta seguinte (1) ou para a anterior (-1), ou nada
 * (0) num toque leve. Devolve null quando a roda fica com o navegador: giro de lado, ou resposta mais alta que a
 * mesa que ainda tem o que rolar nesse sentido.
 */
export function wheelStep(delta: { x: number; y: number }, page: Span, desk: Span): -1 | 0 | 1 | null {
  if (Math.abs(delta.x) > Math.abs(delta.y)) return null;
  const down = delta.y > 0;
  if (down ? page.bottom > desk.bottom + 2 : page.top < desk.top - 2) return null;
  if (Math.abs(delta.y) < WHEEL_MIN) return 0;
  return down ? 1 : -1;
}

/** Depois de passar uma resposta, a roda descansa este tempo (ms). */
const WHEEL_REST = 650;
/** Giro que chega durante o descanso o estica até este tempo (ms) depois dele: é o embalo do trackpad. */
const WHEEL_TAIL = 120;

/**
 * Até quando a roda descansa, dado um giro que chegou em `now`: o que passou de resposta (`stepped`) começa o
 * descanso; o que chegou durante o descanso (`rest`) o estica, para um gesto só passar uma resposta só.
 */
export function wheelRest(rest: number, now: number, stepped: boolean): number {
  return stepped ? now + WHEEL_REST : Math.max(rest, now + WHEEL_TAIL);
}

/** A resposta para onde a mesa está indo sozinha, e até quando se espera que ela chegue. */
export interface Heading {
  id: string;
  until: number;
}

/**
 * A rolagem parou com a resposta `at` à vista: ela já pode virar a resposta da mesa? Só não quando a mesa está indo
 * sozinha até outra (`heading`) e ainda está no prazo: uma pausa no meio do caminho não troca de resposta.
 */
export function arrived(at: string | undefined, heading: Heading | null, now: number): boolean {
  return !heading || at === heading.id || now >= heading.until;
}

/** Duração da abertura: 2,5 s; 1,2 s dentro de um iframe (no site de outra pessoa); nada se o sistema pede menos movimento. */
export function splashMs({ embedded, reducedMotion }: { embedded: boolean; reducedMotion: boolean }): number {
  if (reducedMotion) return 0;
  return embedded ? 1200 : 2500;
}
