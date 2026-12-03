import { describe, expect, it } from "vitest";
import { handoffState, humanButton, revertVote, withVote } from "./support";

describe("joinha e atendimento na tela", () => {
  it("Joinha registrado: o voto marca o botão, e tocar no outro troca o voto", () => {
    const up = withVote({}, "t1", "up");
    expect(up).toEqual({ t1: "up" });
    expect(withVote(up, "t1", "down")).toEqual({ t1: "down" });
    expect(withVote(up, "t2", "down")).toEqual({ t1: "up", t2: "down" });
  });

  it("Joinha que falhou: o botão volta a como estava", () => {
    // primeiro voto que a API não registrou: nada fica marcado
    expect(revertVote({ t1: "up" }, "t1", "up", undefined)).toEqual({});
    // troca de voto que falhou: volta o voto anterior
    expect(revertVote({ t1: "down" }, "t1", "down", "up")).toEqual({ t1: "up" });
    // a pessoa já votou de novo: o voto mais novo fica
    expect(revertVote({ t1: "up" }, "t1", "down", undefined)).toEqual({ t1: "up" });
  });

  it("Falar com uma pessoa: 'Chamando…' enquanto a API responde, e depois o protocolo", () => {
    expect(humanButton({ status: "idle" })).toEqual({ label: "human", disabled: false });
    expect(humanButton({ status: "pending" })).toEqual({ label: "calling", disabled: true });
    expect(humanButton({ status: "done", protocol: "LINA-7F3K2Q" })).toEqual({ label: "sent", disabled: true });
  });

  it("Pedido repetido: com o atendimento já pedido, o botão não pede de novo", () => {
    expect(humanButton({ status: "done", protocol: "LINA-7F3K2Q" }).disabled).toBe(true);
    expect(humanButton({ status: "pending" }).disabled).toBe(true);
  });

  it("Atendimento que falhou: 'Tentar de novo', sem protocolo", () => {
    expect(humanButton({ status: "error" })).toEqual({ label: "retry", disabled: false });
  });

  it("'Não sei' com protocolo: o atendimento que a API registrou vem na resposta e vale", () => {
    const handoff = { protocol: "LINA-7F3K2Q", createdAt: "2026-12-03T12:00:00.000Z" };
    expect(handoffState(undefined, { handoff })).toEqual({ status: "done", protocol: "LINA-7F3K2Q" });
    expect(handoffState({ status: "error" }, { handoff })).toEqual({ status: "done", protocol: "LINA-7F3K2Q" });
    expect(handoffState(undefined, {})).toEqual({ status: "idle" });
    expect(handoffState({ status: "pending" }, undefined)).toEqual({ status: "pending" });
  });
});
