import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useI18n } from "../i18n";
import type { Layout } from "../lib/layout";
import { TOUR_STEPS, pickTargets, placeCard, spotBox, unionBox, visibleSteps } from "../lib/tour";
import type { Box, CardPlace, TourStep } from "../lib/tour";

/** Os elementos do seletor que estão desenhados na tela (os escondidos por `display: none` não têm retângulo). */
function elementsOf(selector: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => {
    const rect = el.getBoundingClientRect();
    return el.getClientRects().length > 0 && rect.width > 0 && rect.height > 0;
  });
}

const boxOf = (el: HTMLElement): Box => {
  const rect = el.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
};

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

const visible = (selector: string) => elementsOf(selector).length > 0;

const sameSteps = (a: TourStep[], b: TourStep[]) => a.length === b.length && a.every((step, i) => step.id === b[i]?.id);

const sameBox = (a: Box | null, b: Box | null) => (a === null || b === null ? a === b : a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

/** A posição anterior do cartão, se é a mesma; senão a nova. */
const samePlace = (prev: CardPlace | null, next: CardPlace): CardPlace => (prev && prev.top === next.top && prev.left === next.left && prev.side === next.side && prev.caret === next.caret ? prev : next);

/**
 * O TOUR por cima da tela de verdade. A página escurece, um recorte iluminado desliza de um elemento ao outro (a
 * união dos alvos do passo, lib/tour.ts) e o cartão fica ao lado, com a seta apontando para o alvo. Passo cujo
 * elemento não está na tela é pulado; a tela atrás não recebe clique. → e Enter avançam, ← volta, Esc pula; o foco
 * fica preso no cartão e volta para onde estava ao fechar. Os elementos são medidos a cada passo e a cada mudança de
 * tamanho. Trocar de tela (mesa ↔ conversa) recomeça do primeiro passo.
 */
export function Tour({ layout, onClose }: { layout: Layout; onClose: () => void }) {
  const { t } = useI18n();
  const [list, setList] = useState<TourStep[]>(() => visibleSteps(TOUR_STEPS[layout], visible));
  const [index, setIndex] = useState(0);
  const shownLayout = useRef(layout);
  useLayoutEffect(() => {
    if (shownLayout.current === layout) return;
    shownLayout.current = layout;
    setList(visibleSteps(TOUR_STEPS[layout], visible));
    setIndex(0);
  }, [layout]);

  const at = Math.min(index, list.length - 1);
  const step = list[at];
  const first = at === 0;
  const last = at >= list.length - 1;
  const [spot, setSpot] = useState<Box | null>(null);
  const [place, setPlace] = useState<CardPlace | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);

  // mede os alvos do passo e o cartão; só troca o estado quando a medida mudou, para não redesenhar à toa
  const measure = useCallback(() => {
    if (!step) return;
    const next = visibleSteps(TOUR_STEPS[layout], visible);
    setList((prev) => (sameSteps(prev, next) ? prev : next));
    const union = unionBox(pickTargets(step, visible).flatMap(elementsOf).map(boxOf));
    const view = viewport();
    const target = union ? spotBox(union, view) : null;
    setSpot((prev) => (sameBox(prev, target) ? prev : target));
    const box = card.current;
    if (box) setPlace((prev) => samePlace(prev, placeCard({ target, card: { width: box.offsetWidth, height: box.offsetHeight }, viewport: view })));
  }, [step, layout]);
  // a cada passo, mede e fica de olho no tamanho dos alvos dele (um observador por passo: a primeira chamada dele é só mais uma medida)
  useLayoutEffect(() => {
    measure();
    if (!step || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    pickTargets(step, visible).flatMap(elementsOf).forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [measure, step]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  // o foco vai para o botão principal de cada passo, assim que o cartão tem lugar (antes disso ele está invisível e
  // não aceita foco), e, ao fechar, volta para onde estava (o botão que abriu)
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  const placed = place !== null;
  useEffect(() => {
    if (placed) nextButton.current?.focus({ preventScroll: true });
  }, [step, placed]);

  const forward = useCallback(() => {
    if (last) onClose();
    else setIndex(at + 1);
  }, [last, at, onClose]);
  const back = useCallback(() => setIndex(Math.max(0, at - 1)), [at]);

  // As teclas são lidas na captura e param aí: a mesa (↑/↓) e o chat do widget (Esc) não as veem por trás do tour.
  // Quem também ouve na captura e foi registrado antes (o leitor de documento) confere `.tour` na tela.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopImmediatePropagation();
        forward();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopImmediatePropagation();
        back();
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "PageUp" || event.key === "PageDown") {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (event.key === "Tab") {
        const buttons = card.current?.querySelectorAll<HTMLElement>("button");
        if (!buttons?.length) return;
        const firstButton = buttons[0];
        const lastButton = buttons[buttons.length - 1];
        const focused = document.activeElement;
        if (event.shiftKey && focused === firstButton) {
          event.preventDefault();
          lastButton.focus();
        } else if (!event.shiftKey && focused === lastButton) {
          event.preventDefault();
          firstButton.focus();
        } else if (!card.current?.contains(focused)) {
          event.preventDefault();
          firstButton.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [forward, back, onClose]);

  if (!step) return null;
  const texts = t.tour.steps[step.id];
  const view = viewport();
  const spotStyle: CSSProperties = spot ?? { top: view.height / 2, left: view.width / 2, width: 0, height: 0 };
  const cardStyle = place ? ({ top: place.top, left: place.left, "--caret": `${place.caret ?? 0}px` } as CSSProperties) : { visibility: "hidden" as const };
  return (
    <div className="tour">
      <div className="tour__spot" style={spotStyle} aria-hidden="true" />
      <div key={step.id} ref={card} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text" className={`tour__card tour__card--${place?.side ?? "center"}`} style={cardStyle}>
        <div className="tour__head">
          <span className="tour__face" aria-hidden="true" />
          <h2 id="tour-title" className="tour__title">
            {texts.title}
          </h2>
          {/* o "Pular" fica no alto, para o pé do cartão ter só os pontos e os dois botões de andar: cabem em qualquer passo */}
          <button type="button" className="tour__ghost tour__skip" onClick={onClose}>
            {first ? t.tour.notNow : t.tour.skip}
          </button>
        </div>
        <p id="tour-text" className="tour__text">
          {texts.text}
        </p>
        <div className="tour__foot">
          <span className="tour__dots" aria-hidden="true">
            {list.map((item, i) => (
              <i key={item.id} className={`tour__dot${i === at ? " tour__dot--on" : ""}`} />
            ))}
          </span>
          <span className="visually-hidden">{t.tour.progress(at + 1, list.length)}</span>
          <span className="tour__buttons">
            {!first && (
              <button type="button" className="tour__ghost" onClick={back}>
                {t.tour.back}
              </button>
            )}
            <button ref={nextButton} type="button" className="tour__next" onClick={forward}>
              {first ? t.tour.start : last ? t.tour.done : t.tour.next}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
