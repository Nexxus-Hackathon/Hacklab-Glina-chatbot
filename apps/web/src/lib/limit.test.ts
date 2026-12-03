import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { pt } from "../i18n/pt";
import { RATE_LIMIT_DEFAULT_MS, RATE_LIMIT_MAX_MS, rateLimitWait } from "./limit";
import { speech } from "./speech";
import type { SpeechInput } from "./speech";

/** O erro que o cliente http lança: status e, no 429, em quantos segundos tentar de novo. */
const apiError = (status: number, retryAfter?: number) => Object.assign(new Error("x"), { status, retryAfter });

describe("perguntas demais (429)", () => {
  it("429 da API: espera os segundos que ela mandou", () => {
    expect(rateLimitWait(apiError(429, 12))).toBe(12_000);
  });

  it("429 sem prazo: espera um pouco; prazo longo demais fica no máximo", () => {
    expect(rateLimitWait(apiError(429))).toBe(RATE_LIMIT_DEFAULT_MS);
    expect(rateLimitWait(apiError(429, 3600))).toBe(RATE_LIMIT_MAX_MS);
    expect(RATE_LIMIT_MAX_MS).toBe(60_000);
  });

  it("outro erro não é limite: não espera", () => {
    expect(rateLimitWait(apiError(500))).toBeNull();
    expect(rateLimitWait(apiError(0))).toBeNull();
    expect(rateLimitWait(new Error("x"))).toBeNull();
    expect(rateLimitWait("x")).toBeNull();
  });

  const base: SpeechInput = { phase: "error", poke: null, happyCount: 0, hover: false, typing: false, trick: false, anger: 0 };

  it("No chat: o 429 vira uma frase amigável, nos dois idiomas", () => {
    expect(speech(pt, { ...base, limited: true })).toEqual({ text: pt.say.tooMany, tone: "amber" });
    expect(speech(en, { ...base, limited: true }).text).toBe(en.say.tooMany);
    expect(speech(pt, base).text).toBe(pt.say.error);
    expect(pt.say.tooMany).not.toBe(pt.say.error);
  });

  it("No placar: pausa por limite aparece no balão em vez do andamento", () => {
    const gabarito = { status: "running" as const, done: 12, total: 30, misses: 0, paused: true };
    expect(speech(pt, { ...base, phase: "idle", gabarito }).text).toBe(pt.say.gabaritoPaused(12, 30));
    expect(en.say.gabaritoPaused(12, 30)).toMatch(/12/);
  });
});
