import { describe, expect, it } from "vitest";
import { abstainedBadge, handoffState, humanButton, voteStep, withVote } from "./support";
import type { VoteEvent, VoteState } from "./support";

describe("joinha e atendimento na tela", () => {
  /** Passa os eventos pelo joinha e devolve o estado final e os votos mandados para a API, na ordem. */
  function play(events: VoteEvent[], start: VoteState = {}) {
    let state = start;
    const sent: string[] = [];
    for (const event of events) {
      const step = voteStep(state, event);
      state = step.state;
      if (step.send) sent.push(step.send);
    }
    return { state, sent };
  }

  it("Joinha registrado: o voto marca o botão, e tocar no outro troca o voto", () => {
    expect(withVote({}, "t1", "up")).toEqual({ t1: "up" });
    expect(withVote({ t1: "up" }, "t1", undefined)).toEqual({});
    expect(play([{ type: "tap", value: "up" }])).toEqual({ state: { shown: "up", sending: "up" }, sent: ["up"] });
    expect(play([{ type: "tap", value: "up" }, { type: "ok" }])).toEqual({ state: { shown: "up", confirmed: "up" }, sent: ["up"] });
    const changed = play([{ type: "tap", value: "up" }, { type: "ok" }, { type: "tap", value: "down" }, { type: "ok" }]);
    expect(changed).toEqual({ state: { shown: "down", confirmed: "down" }, sent: ["up", "down"] });
  });

  it("Joinha registrado: com um voto indo, o seguinte espera a vez, e só o mais novo vai", () => {
    const run = play([{ type: "tap", value: "up" }, { type: "tap", value: "down" }, { type: "tap", value: "up" }, { type: "tap", value: "down" }, { type: "ok" }, { type: "ok" }]);
    expect(run).toEqual({ state: { shown: "down", confirmed: "down" }, sent: ["up", "down"] });
    // tocar de novo no que já está marcado não manda nada
    expect(play([{ type: "tap", value: "up" }], { shown: "up", confirmed: "up" }).sent).toEqual([]);
  });

  it("Joinha que falhou: o botão volta a como estava", () => {
    expect(play([{ type: "tap", value: "up" }, { type: "fail" }])).toEqual({ state: { shown: undefined, confirmed: undefined }, sent: ["up"] });
    // up e down, as duas falham: nada fica marcado
    expect(play([{ type: "tap", value: "up" }, { type: "tap", value: "down" }, { type: "fail" }, { type: "fail" }]).state.shown).toBeUndefined();
    // up registrado, down falha: fica up
    expect(play([{ type: "tap", value: "up" }, { type: "ok" }, { type: "tap", value: "down" }, { type: "fail" }]).state.shown).toBe("up");
    // up registrado, down e up enquanto a API não responde: o up já está registrado, então não vai de novo
    expect(play([{ type: "tap", value: "up" }, { type: "ok" }, { type: "tap", value: "down" }, { type: "tap", value: "up" }, { type: "fail" }])).toEqual({
      state: { shown: "up", confirmed: "up" },
      sent: ["up", "down"],
    });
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

  it("'Não sei' com protocolo: o selo diz 'Encaminhado a uma pessoa' só com o atendimento registrado", () => {
    expect(abstainedBadge({ status: "done", protocol: "LINA-7F3K2Q" })).toBe("handedOff");
    // data que não existe, ou API que não mandou o atendimento: o selo não promete nada
    expect(abstainedBadge({ status: "idle" })).toBe("noSource");
    expect(abstainedBadge({ status: "pending" })).toBe("noSource");
    expect(abstainedBadge({ status: "error" })).toBe("noSource");
  });

  it("'Não sei' com protocolo: o atendimento que a API registrou vem na resposta e vale", () => {
    const handoff = { protocol: "LINA-7F3K2Q", createdAt: "2026-12-03T12:00:00.000Z" };
    expect(handoffState(undefined, { handoff })).toEqual({ status: "done", protocol: "LINA-7F3K2Q" });
    expect(handoffState({ status: "error" }, { handoff })).toEqual({ status: "done", protocol: "LINA-7F3K2Q" });
    expect(handoffState(undefined, {})).toEqual({ status: "idle" });
    expect(handoffState({ status: "pending" }, undefined)).toEqual({ status: "pending" });
  });
});
