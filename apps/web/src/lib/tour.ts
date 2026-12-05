import type { Layout } from "./layout";
import { browserStorage } from "./visit";
import type { VisitStorage } from "./visit";

/**
 * O TOUR DA PRIMEIRA VISITA. A página escurece e um recorte iluminado desliza de um elemento ao outro, com um cartão
 * ao lado dizendo o que ele faz. Aqui ficam as funções puras: os passos de cada tela (seletores do que iluminar), a
 * marca de "já viu" no navegador, a decisão de abrir sozinho e a geometria do recorte e do cartão. O componente
 * (components/Tour.tsx) mede os elementos e desenha.
 */

/** A chave no localStorage. */
export const TOUR_KEY = "lina.tour";

/** A versão do tour guardada como marca de visto: mudou o tour de verdade, suba o número e todo mundo o vê de novo uma vez. */
export const TOUR_VERSION = 1;

/** Folga do recorte em volta do elemento, em px. */
export const SPOT_PAD = 8;

export type TourStepId = "welcome" | "ask" | "desk" | "trick" | "gabarito" | "history" | "embed" | "compliance" | "tools" | "chatAsk" | "chatNew" | "chatTrick" | "chatMore";

/**
 * Um passo: os seletores do que iluminar (a união dos visíveis). Sem nenhum visível, vale `fallback`; sem nada, o
 * passo é pulado, a não ser que seja `always` (as boas-vindas, que então ficam no meio da tela).
 */
export interface TourStep {
  id: TourStepId;
  targets: string[];
  fallback?: string[];
  always?: true;
}

/** Os passos de cada tela, na ordem. Os seletores são classes das telas (DeskView, ChatView, Controls, Footer). */
export const TOUR_STEPS: Record<Layout, TourStep[]> = {
  desk: [
    { id: "welcome", targets: [".lina-col__figure"], always: true },
    { id: "ask", targets: [".try", ".ask-box"] },
    { id: "desk", targets: [".desk"] },
    { id: "trick", targets: [".trick-toggle"] },
    { id: "gabarito", targets: [".gabarito-teaser", ".gabarito-card"] },
    { id: "history", targets: [".side__panel"], fallback: [".side__toggle"] },
    // os dois atalhos do rodapé só existem fora de um iframe: dentro dele, os passos somem
    { id: "embed", targets: [".footer__link--embed"] },
    { id: "compliance", targets: [".footer__link--compliance"] },
    { id: "tools", targets: [".footer__tools"] },
  ],
  chat: [
    { id: "welcome", targets: [".welcome__figure"], fallback: [".chat-page__header .lina"], always: true },
    { id: "chatAsk", targets: [".welcome__examples", ".chat-page__bottom"] },
    { id: "chatNew", targets: [".chat-page__new"] },
    { id: "chatTrick", targets: [".icon-button--trick"] },
    { id: "chatMore", targets: [".more"] },
  ],
};

/** Se o que está guardado é a marca desta versão do tour. */
export function tourSeen(stored: string | null): boolean {
  return stored === String(TOUR_VERSION);
}

/** Lê a marca. Sem armazenamento, ou com ele bloqueado, o tour não foi visto. */
export function loadTourSeen(store: VisitStorage | null = browserStorage()): boolean {
  try {
    return tourSeen(store?.getItem(TOUR_KEY) ?? null);
  } catch {
    return false;
  }
}

/** Grava a marca. Armazenamento bloqueado ou cheio: o tour volta na próxima visita, e só. */
export function saveTourSeen(store: VisitStorage | null = browserStorage()): void {
  try {
    store?.setItem(TOUR_KEY, String(TOUR_VERSION));
  } catch {
    // sem armazenamento: vale só para esta visita
  }
}

/** Se o tour abre sozinho: só na primeira visita, fora de um iframe e sem pergunta pronta no link (?q=). */
export function tourAutoStart({ seen, embedded, linkedQuestion }: { seen: boolean; embedded: boolean; linkedQuestion: boolean }): boolean {
  return !seen && !embedded && !linkedQuestion;
}

/** Os seletores que o passo ilumina: os alvos visíveis ou, sem nenhum, a reserva visível. */
export function pickTargets(step: TourStep, visible: (selector: string) => boolean): string[] {
  const targets = step.targets.filter(visible);
  if (targets.length > 0) return targets;
  return (step.fallback ?? []).filter(visible);
}

/** Os passos que têm o que iluminar na tela, mais os que ficam sempre. */
export function visibleSteps(steps: TourStep[], visible: (selector: string) => boolean): TourStep[] {
  return steps.filter((step) => step.always || pickTargets(step, visible).length > 0);
}

/** Um retângulo na janela, em px. */
export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** O menor retângulo que cobre todos. Sem nenhum, null. */
export function unionBox(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null;
  const top = Math.min(...boxes.map((b) => b.top));
  const left = Math.min(...boxes.map((b) => b.left));
  const bottom = Math.max(...boxes.map((b) => b.top + b.height));
  const right = Math.max(...boxes.map((b) => b.left + b.width));
  return { top, left, width: right - left, height: bottom - top };
}

/** O recorte: o alvo com folga em volta, cortado na janela. */
export function spotBox(target: Box, viewport: Size, pad: number = SPOT_PAD): Box {
  const top = Math.max(0, target.top - pad);
  const left = Math.max(0, target.left - pad);
  const bottom = Math.min(viewport.height, target.top + target.height + pad);
  const right = Math.min(viewport.width, target.left + target.width + pad);
  return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export type CardSide = "below" | "above" | "right" | "left" | "center";

/** Onde o cartão fica e de que lado do alvo; `caret` é onde a seta aponta, em px, ao longo da borda do cartão. */
export interface CardPlace {
  top: number;
  left: number;
  side: CardSide;
  caret: number | null;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** A seta fica a pelo menos isto das pontas do cartão, em px. */
const CARET_MARGIN = 20;

/**
 * A posição do cartão: abaixo do alvo quando cabe (com `gap` até ele e `margin` até a borda da janela), senão acima,
 * senão à direita, senão à esquerda, senão por cima dele, centralizado. Sem alvo, no meio da janela.
 */
export function placeCard({ target, card, viewport, gap = 14, margin = 12 }: { target: Box | null; card: Size; viewport: Size; gap?: number; margin?: number }): CardPlace {
  const centered = { top: (viewport.height - card.height) / 2, left: (viewport.width - card.width) / 2 };
  if (!target) return { ...centered, side: "center", caret: null };
  const centerX = target.left + target.width / 2;
  const centerY = target.top + target.height / 2;
  const maxLeft = viewport.width - margin - card.width;
  const maxTop = viewport.height - margin - card.height;
  const beside = (side: "below" | "above", top: number): CardPlace => {
    const left = clamp(centerX - card.width / 2, margin, maxLeft);
    return { top, left, side, caret: clamp(centerX - left, CARET_MARGIN, card.width - CARET_MARGIN) };
  };
  const aside = (side: "right" | "left", left: number): CardPlace => {
    const top = clamp(centerY - card.height / 2, margin, maxTop);
    return { top, left, side, caret: clamp(centerY - top, CARET_MARGIN, card.height - CARET_MARGIN) };
  };
  if (target.top + target.height + gap + card.height <= viewport.height - margin) return beside("below", target.top + target.height + gap);
  if (target.top - gap - card.height >= margin) return beside("above", target.top - gap - card.height);
  if (target.left + target.width + gap + card.width <= viewport.width - margin) return aside("right", target.left + target.width + gap);
  if (target.left - gap - card.width >= margin) return aside("left", target.left - gap - card.width);
  return { top: clamp(centerY - card.height / 2, margin, maxTop), left: clamp(centerX - card.width / 2, margin, maxLeft), side: "center", caret: null };
}
