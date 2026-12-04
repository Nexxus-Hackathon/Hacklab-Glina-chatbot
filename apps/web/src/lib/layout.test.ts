import { describe, expect, it } from "vitest";
import { DESK_FIT_MAX, DESK_FIT_MIN, DESK_MIN_WIDTH, deskFit, deskFitMax, deskLinaMax, deskLinaSize, layoutFor, splashMs } from "./layout";

describe("layout e abertura", () => {
  it("Web: a mesa, a partir de 900 px de largura", () => {
    expect(DESK_MIN_WIDTH).toBe(900);
    expect(layoutFor(900)).toBe("desk");
    expect(layoutFor(1280)).toBe("desk");
  });

  it("Celular e iframe: a conversa, abaixo de 900 px", () => {
    expect(layoutFor(899)).toBe("chat");
    expect(layoutFor(390)).toBe("chat");
    expect(layoutFor(400)).toBe("chat");
  });

  it("Abertura ao abrir a página: dura até 2,5 s", () => {
    expect(splashMs({ embedded: false, reducedMotion: false })).toBe(2500);
  });

  it("Abertura curta no iframe: no máximo 1,2 s", () => {
    expect(splashMs({ embedded: true, reducedMotion: false })).toBeLessThanOrEqual(1200);
  });

  it("Sem movimento: não há abertura", () => {
    expect(splashMs({ embedded: false, reducedMotion: true })).toBe(0);
    expect(splashMs({ embedded: true, reducedMotion: true })).toBe(0);
  });

  it("Janela baixa: a Lina da mesa encolhe para caber na altura que sobra, entre 72 e 150 px", () => {
    expect(deskLinaSize(400)).toBe(150);
    expect(deskLinaSize(222)).toBe(150);
    expect(deskLinaSize(148)).toBe(100);
    expect(deskLinaSize(60)).toBe(72);
    expect(deskLinaSize(-30)).toBe(72);
  });

  it("Mesa baixa: a resposta encolhe para caber, até 72%, e não mexe quando já cabe", () => {
    // o conteúdo cabe em toda escala até `limit`
    const upTo = (limit: number) => (scale: number) => scale <= limit;
    expect(deskFit(upTo(1))).toBe(1);
    expect(deskFit(upTo(0.9))).toBeGreaterThan(0.87);
    expect(deskFit(upTo(0.9))).toBeLessThanOrEqual(0.9);
    expect(deskFit(upTo(0.8))).toBeLessThanOrEqual(0.8);
    expect(deskFit(upTo(0.8))).toBeGreaterThan(0.77);
    expect(deskFit(upTo(0.5))).toBe(DESK_FIT_MIN);
    // mede poucas vezes: cada medida refaz o desenho da mesa
    let measures = 0;
    deskFit((scale) => (measures++, scale <= 0.85));
    expect(measures).toBeLessThanOrEqual(7);
  });

  it("Mesa larga: a resposta cresce até onde cabe, no máximo 145%, e a Lina vai a 176 px", () => {
    const upTo = (limit: number) => (scale: number) => scale <= limit;
    expect(deskFitMax(974)).toBe(1);
    expect(deskFitMax(1144)).toBe(1.14);
    expect(deskFitMax(1528)).toBe(DESK_FIT_MAX);
    expect(deskFit(upTo(2), 1.45)).toBe(1.45);
    expect(deskFit(upTo(1.2), 1.45)).toBeGreaterThan(1.17);
    expect(deskFit(upTo(1.2), 1.45)).toBeLessThanOrEqual(1.2);
    // o que não cabe em 100% continua encolhendo, com qualquer teto
    expect(deskFit(upTo(0.9), 1.45)).toBeLessThanOrEqual(0.9);
    let measures = 0;
    deskFit((scale) => (measures++, scale <= 1.3), 1.45);
    expect(measures).toBeLessThanOrEqual(8);
    expect(deskLinaMax(1366)).toBe(150);
    expect(deskLinaMax(1920)).toBe(176);
    expect(deskLinaSize(400, deskLinaMax(1920))).toBe(176);
  });
});
