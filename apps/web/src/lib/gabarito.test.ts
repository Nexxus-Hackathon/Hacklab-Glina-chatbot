import { describe, expect, it } from "vitest";
import type { GabaritoScore } from "@app/contract";
import { en } from "../i18n/en";
import { pt } from "../i18n/pt";
import { GABARITO_LIMIT_BUDGET_MS, GabaritoStopped, askUntilAllowed, chunk, gabaritoStatus, okCount } from "./gabarito";
import { linaLook } from "./lina";
import { speech } from "./speech";
import type { SpeechInput } from "./speech";

const score = (ok: [number, number, number], invented = 0): GabaritoScore => ({
  answered: { ok: ok[0], total: 20 },
  abstained: { ok: ok[1], total: 5 },
  refused: { ok: ok[2], total: 5 },
  invented,
});
const calm: SpeechInput = { phase: "idle", poke: null, happyCount: 0, hover: false, typing: false, trick: false, anger: 0 };

describe("placar do gabarito na tela", () => {
  it("Rodar ao vivo: as perguntas vão em grupos, na ordem do gabarito", () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(chunk([], 3)).toEqual([]);
    expect(okCount(score([18, 5, 4]))).toBe(27);
  });

  it("Rodar ao vivo: enquanto roda, a Lina procura e o balão conta as perguntas", () => {
    expect(gabaritoStatus(true, 12, 30, score([10, 2, 0]))).toBe("running");
    expect(linaLook({ poke: null, hover: false, typing: false, phase: "answered", trick: false, gabarito: "running" })).toEqual({ mood: "thinking", tone: "green", motion: "none" });
    expect(speech(pt, { ...calm, gabarito: { status: "running", done: 12, total: 30, misses: 0 } }).text).toBe("Rodando o gabarito: 12 de 30…");
  });

  it("Onde fica: com 30/30 e nenhuma regra inventada, a Lina sorri", () => {
    expect(gabaritoStatus(false, 30, 30, score([20, 5, 5]))).toBe("perfect");
    expect(linaLook({ poke: null, hover: false, typing: false, phase: "idle", trick: false, gabarito: "perfect" })).toEqual({ mood: "happy", tone: "green", motion: "hop", pose: "comemorando" });
    expect(speech(pt, { ...calm, gabarito: { status: "perfect", done: 30, total: 30, misses: 0 } })).toEqual({ text: "30 de 30. Nenhuma regra inventada.", tone: "green" });
  });

  it("Onde fica: com erro, a Lina fica em dúvida e aponta as perguntas em vermelho", () => {
    expect(gabaritoStatus(false, 30, 30, score([19, 5, 5]))).toBe("misses");
    expect(gabaritoStatus(false, 30, 30, score([20, 5, 5], 1))).toBe("misses");
    expect(linaLook({ poke: null, hover: false, typing: false, phase: "idle", trick: false, gabarito: "misses" }).tone).toBe("amber");
    expect(speech(pt, { ...calm, gabarito: { status: "misses", done: 30, total: 30, misses: 2 } }).text).toBe("Errei 2. Estão em vermelho na lista.");
  });

  it("antes de rodar, ou com a rodada interrompida, o placar não muda o humor da Lina", () => {
    expect(gabaritoStatus(false, 0, 30, score([0, 0, 0]))).toBeNull();
    expect(gabaritoStatus(false, 12, 30, score([12, 0, 0]))).toBeNull();
    expect(linaLook({ poke: "giggle", hover: false, typing: false, phase: "idle", trick: false, gabarito: "running" }).mood).toBe("giggle");
  });

  it("Português e inglês: as falas do placar existem nos dois idiomas", () => {
    expect(en.say.gabaritoPerfect(30)).not.toBe(pt.say.gabaritoPerfect(30));
    expect(en.gabaritoRows).toHaveProperty("invented");
  });
});

describe("placar e o limite de perguntas da API", () => {
  const limited = () => Object.assign(new Error("429"), { status: 429, retryAfter: 10 });

  it("Limite no meio do placar: a pergunta espera quantas vezes for preciso e conta a resposta", async () => {
    let calls = 0;
    const waits: number[] = [];
    const answer = await askUntilAllowed(
      async () => {
        calls += 1;
        if (calls <= 5) throw limited();
        return "resposta";
      },
      { sleep: async (ms) => void waits.push(ms), isCurrent: () => true, budgetMs: GABARITO_LIMIT_BUDGET_MS },
    );
    expect(answer).toBe("resposta");
    expect(calls).toBe(6);
    expect(waits).toEqual([10_000, 10_000, 10_000, 10_000, 10_000]);
  });

  it("Placar parado durante a espera: nenhuma pergunta sai depois", async () => {
    let current = true;
    let calls = 0;
    const run = askUntilAllowed(
      async () => {
        calls += 1;
        throw limited();
      },
      { sleep: async () => void (current = false), isCurrent: () => current, budgetMs: GABARITO_LIMIT_BUDGET_MS },
    );
    await expect(run).rejects.toBeInstanceOf(GabaritoStopped);
    expect(calls).toBe(1);
  });

  it("Outro erro (API fora do ar) não espera; limite que não passa no tempo máximo vira erro", async () => {
    const waits: number[] = [];
    const sleep = async (ms: number) => void waits.push(ms);
    const down = Object.assign(new Error("500"), { status: 500 });
    await expect(askUntilAllowed(async () => Promise.reject(down), { sleep, isCurrent: () => true, budgetMs: 60_000 })).rejects.toBe(down);
    expect(waits).toEqual([]);
    await expect(askUntilAllowed(async () => Promise.reject(limited()), { sleep, isCurrent: () => true, budgetMs: 30_000 })).rejects.toMatchObject({ status: 429 });
    expect(waits).toEqual([10_000, 10_000, 10_000]);
    expect(GABARITO_LIMIT_BUDGET_MS).toBeGreaterThanOrEqual(120_000);
  });
});
