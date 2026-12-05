import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { pt } from "../i18n/pt";
import { TOUR_KEY, TOUR_STEPS, loadTourSeen, pickTargets, placeCard, saveTourSeen, spotBox, tourAutoStart, tourSeen, unionBox, visibleSteps } from "./tour";
import type { Box } from "./tour";

/** Um armazenamento de mentira, com o mesmo jeito do localStorage. */
function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const VIEW = { width: 1000, height: 800 };
const CARD = { width: 340, height: 200 };
const box = (top: number, left: number, width: number, height: number): Box => ({ top, left, width, height });

describe("tour da primeira visita", () => {
  it("Primeira visita: sem marca guardada o tour abre sozinho", () => {
    expect(tourSeen(null)).toBe(false);
    expect(tourSeen("0")).toBe(false);
    expect(tourSeen("x")).toBe(false);
    expect(tourSeen("1")).toBe(true);
    expect(tourAutoStart({ seen: false, embedded: false, linkedQuestion: false })).toBe(true);
  });

  it("Visita seguinte não abre", () => {
    expect(tourAutoStart({ seen: true, embedded: false, linkedQuestion: false })).toBe(false);
  });

  it("Iframe e link com pergunta não abrem sozinhos", () => {
    expect(tourAutoStart({ seen: false, embedded: true, linkedQuestion: false })).toBe(false);
    expect(tourAutoStart({ seen: false, embedded: false, linkedQuestion: true })).toBe(false);
  });

  it("Sem localStorage o tour volta a cada visita", () => {
    expect(loadTourSeen(null)).toBe(false);
    expect(() => saveTourSeen(null)).not.toThrow();
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    };
    expect(loadTourSeen(broken)).toBe(false);
    expect(() => saveTourSeen(broken)).not.toThrow();
  });

  it("O fim marca como visto: a marca gravada é lida na visita seguinte", () => {
    const store = fakeStorage();
    expect(loadTourSeen(store)).toBe(false);
    saveTourSeen(store);
    expect(store.data.get(TOUR_KEY)).toBe("1");
    expect(loadTourSeen(store)).toBe(true);
  });

  it("Passo cujo elemento não está na tela é pulado; as boas-vindas ficam sempre", () => {
    const onScreen = new Set([".lina-col__figure", ".ask-box", ".desk", ".footer__tools"]);
    const visible = (selector: string) => onScreen.has(selector);
    expect(visibleSteps(TOUR_STEPS.desk, visible).map((step) => step.id)).toEqual(["welcome", "ask", "desk", "tools"]);
    expect(visibleSteps(TOUR_STEPS.desk, () => false).map((step) => step.id)).toEqual(["welcome"]);
    expect(visibleSteps(TOUR_STEPS.chat, () => false).map((step) => step.id)).toEqual(["welcome"]);
  });

  it("O widget e o painel do compliance são passos próprios da mesa, apontando para os atalhos do rodapé, antes do canto do idioma", () => {
    const ids = TOUR_STEPS.desk.map((step) => step.id);
    expect(ids.slice(-3)).toEqual(["embed", "compliance", "tools"]);
    expect(TOUR_STEPS.desk.find((step) => step.id === "embed")?.targets).toEqual([".footer__link--embed"]);
    expect(TOUR_STEPS.desk.find((step) => step.id === "compliance")?.targets).toEqual([".footer__link--compliance"]);
    // dentro de um iframe os atalhos não existem, e os dois passos somem
    const onScreen = new Set([".lina-col__figure", ".footer__tools"]);
    expect(visibleSteps(TOUR_STEPS.desk, (selector) => onScreen.has(selector)).map((step) => step.id)).toEqual(["welcome", "tools"]);
  });

  it("O recorte usa os alvos visíveis e, sem nenhum, a reserva do passo (a barra aberta ou só o botão dela)", () => {
    const history = TOUR_STEPS.desk.find((step) => step.id === "history")!;
    expect(pickTargets(history, (selector) => selector === ".side__toggle")).toEqual([".side__toggle"]);
    expect(pickTargets(history, () => true)).toEqual([".side__panel"]);
    const ask = TOUR_STEPS.desk.find((step) => step.id === "ask")!;
    expect(pickTargets(ask, () => true)).toEqual([".try", ".ask-box"]);
    expect(pickTargets(ask, (selector) => selector === ".ask-box")).toEqual([".ask-box"]);
    expect(pickTargets(ask, () => false)).toEqual([]);
  });

  it("Todo passo tem título e texto em português e em inglês", () => {
    const ids = [...TOUR_STEPS.desk, ...TOUR_STEPS.chat].map((step) => step.id);
    for (const id of ids) {
      expect(pt.tour.steps[id].title).toBeTruthy();
      expect(pt.tour.steps[id].text).toBeTruthy();
      expect(en.tour.steps[id].title).toBeTruthy();
      expect(en.tour.steps[id].text).toBeTruthy();
    }
  });

  it("O recorte é a união dos elementos, com folga, dentro da janela", () => {
    expect(unionBox([box(10, 10, 20, 20), box(5, 40, 50, 10)])).toEqual(box(5, 10, 80, 25));
    expect(unionBox([])).toBeNull();
    expect(spotBox(box(0, 0, 50, 100), VIEW)).toEqual(box(0, 0, 58, 108));
    expect(spotBox(box(700, 900, 200, 300), VIEW)).toEqual(box(692, 892, 108, 108));
  });

  it("O cartão fica abaixo do alvo quando cabe, senão acima, senão ao lado, senão por cima", () => {
    const below = placeCard({ target: box(100, 300, 200, 40), card: CARD, viewport: VIEW });
    expect(below).toMatchObject({ side: "below", top: 154, left: 230, caret: 170 });
    const above = placeCard({ target: box(700, 300, 200, 40), card: CARD, viewport: VIEW });
    expect(above).toMatchObject({ side: "above", top: 486, left: 230, caret: 170 });
    const right = placeCard({ target: box(0, 0, 300, 800), card: CARD, viewport: VIEW });
    expect(right).toMatchObject({ side: "right", left: 314, top: 300, caret: 100 });
    const left = placeCard({ target: box(0, 700, 300, 800), card: CARD, viewport: VIEW });
    expect(left).toMatchObject({ side: "left", left: 346, top: 300, caret: 100 });
    const center = placeCard({ target: box(0, 0, 1000, 800), card: CARD, viewport: VIEW });
    expect(center).toMatchObject({ side: "center", top: 300, left: 330, caret: null });
  });

  it("Sem alvo o cartão fica no meio da janela", () => {
    expect(placeCard({ target: null, card: CARD, viewport: VIEW })).toEqual({ side: "center", top: 300, left: 330, caret: null });
  });

  it("O cartão não sai da janela e a seta continua apontando para o alvo", () => {
    const edge = placeCard({ target: box(100, 960, 40, 40), card: CARD, viewport: VIEW });
    expect(edge.left).toBe(648);
    expect(edge.caret).toBe(320);
    const start = placeCard({ target: box(100, 0, 40, 40), card: CARD, viewport: VIEW });
    expect(start.left).toBe(12);
    expect(start.caret).toBe(20);
  });
});
