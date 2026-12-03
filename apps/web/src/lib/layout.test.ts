import { describe, expect, it } from "vitest";
import { DESK_MIN_WIDTH, deskLinaSize, layoutFor, splashMs } from "./layout";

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
});
