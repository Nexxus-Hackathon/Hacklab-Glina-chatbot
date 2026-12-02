import { describe, expect, it } from "vitest";
import { STREAK_GAP_MS, angerLevel, faceFor, linaLook, nextStreak, pokeHoldMs, pokeMood, refusedCount } from "./lina";
import type { LookInput } from "./lina";

const calm: LookInput = { poke: null, hover: false, typing: false, phase: "idle", trick: false };

describe("emoções da Lina", () => {
  it("Cliques seguidos: o humor sobe de contente a brava conforme a sequência", () => {
    const moods = Array.from({ length: 11 }, (_, i) => pokeMood(i + 1));
    expect(moods).toEqual(["happy", "happy", "giggle", "giggle", "dizzy", "dizzy", "grumpy", "grumpy", "grumpy", "angry", "angry"]);
    expect(linaLook({ ...calm, poke: "angry" })).toEqual({ mood: "angry", tone: "red", motion: "shake" });
    expect(linaLook({ ...calm, poke: "giggle" })).toEqual({ mood: "giggle", tone: "green", motion: "jiggle" });
  });

  it("Cliques seguidos: só conta como seguido com menos de 1,2 s entre um clique e outro", () => {
    expect(nextStreak(0, 0, 10_000)).toBe(1);
    expect(nextStreak(4, 10_000, 10_000 + STREAK_GAP_MS - 1)).toBe(5);
    expect(nextStreak(4, 10_000, 10_000 + STREAK_GAP_MS)).toBe(1);
  });

  it("Volta ao normal: o humor do clique passa em até 3,5 s", () => {
    for (const mood of ["happy", "giggle", "dizzy", "grumpy", "angry"] as const) {
      expect(pokeHoldMs(mood)).toBeLessThanOrEqual(3500);
    }
    expect(linaLook(calm).mood).toBe("idle");
  });

  it("Mouse em cima: sorri e pula, mas não quando está brava ou em dúvida", () => {
    expect(linaLook({ ...calm, hover: true })).toEqual({ mood: "happy", tone: "green", motion: "hop" });
    expect(linaLook({ ...calm, hover: true, phase: "answered" }).mood).toBe("happy");
    expect(linaLook({ ...calm, hover: true, phase: "refused" }).mood).toBe("angry");
    expect(linaLook({ ...calm, hover: true, phase: "abstained" }).mood).toBe("abstain");
    expect(faceFor("happy")).toMatchObject({ mouth: "smile", brows: null });
    expect(faceFor("happy").blush).toBeGreaterThan(0);
  });

  it("parada, a Lina é só olhos: sem boca, sobrancelha nem bochecha", () => {
    for (const mood of ["idle", "typing", "thinking", "answered", "abstain"] as const) {
      expect(faceFor(mood)).toMatchObject({ brows: null, blush: 0, mouth: null });
    }
  });
});

describe("respostas e cores", () => {
  it("Tentativa recusada: a Lina fica vermelha, franze a testa e treme, no modo ou fora dele", () => {
    expect(linaLook({ ...calm, phase: "refused" })).toEqual({ mood: "angry", tone: "red", motion: "shake" });
    expect(linaLook({ ...calm, phase: "refused", trick: true }).tone).toBe("red");
    expect(faceFor("angry")).toMatchObject({ brows: [24, -24], mouth: "frown" });
  });

  it("Não sei: a Lina fica âmbar, com cara de dúvida", () => {
    expect(linaLook({ ...calm, phase: "abstained" })).toEqual({ mood: "abstain", tone: "amber", motion: "none" });
  });

  it("Entrar no modo: a Lina fica azul", () => {
    expect(linaLook({ ...calm, trick: true }).tone).toBe("blue");
    expect(linaLook({ ...calm, trick: true, phase: "searching" })).toEqual({ mood: "thinking", tone: "blue", motion: "none" });
  });

  it("Cada vez mais brava: 1ª, 2ª e da 3ª recusa em diante", () => {
    const kinds = ["answered", "refused", "abstained", "refused", "refused", "refused"] as const;
    expect([...kinds].map((_, i) => angerLevel([...kinds], i))).toEqual([0, 1, 0, 2, 3, 3]);
  });

  it("Tentativa recusada: o placar da Lina conta as recusas", () => {
    expect(refusedCount([])).toBe(0);
    expect(refusedCount(["refused", "answered", undefined, "refused"])).toBe(2);
  });
});

describe("voz", () => {
  it("Falar a pergunta: com o microfone aberto, a Lina fica ouvindo, mesmo com uma recusa na mesa", () => {
    expect(linaLook({ ...calm, listening: true })).toEqual({ mood: "typing", tone: "green", motion: "none" });
    expect(linaLook({ ...calm, listening: true, phase: "refused" }).mood).toBe("typing");
    expect(linaLook({ ...calm, listening: true, trick: true }).tone).toBe("blue");
    // o clique ainda ganha
    expect(linaLook({ ...calm, listening: true, poke: "giggle" }).mood).toBe("giggle");
  });
});
