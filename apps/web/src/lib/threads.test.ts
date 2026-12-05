import { describe, expect, it } from "vitest";
import { freshPlace, modeOf, neighbor, placeOf, refusedIn, threadsOf } from "./threads";

const turn = (id: string, thread: string) => ({ id, thread });

describe("conversas da visita", () => {
  it("Lista de conversas: da mais nova para a mais antiga, com as perguntas de cada uma na ordem em que foram feitas", () => {
    const turns = [turn("t1", "c1"), turn("t2", "c1"), turn("t3", "c2")];
    expect(threadsOf(turns)).toEqual([
      { id: "c2", turns: [turns[2]] },
      { id: "c1", turns: [turns[0], turns[1]] },
    ]);
  });

  it("Pergunta nova numa conversa antiga: entra nela, e a conversa não muda de lugar na lista", () => {
    const turns = [turn("t1", "c1"), turn("t2", "c2"), turn("t3", "c1")];
    expect(threadsOf(turns).map((thread) => [thread.id, thread.turns.map((item) => item.id)])).toEqual([
      ["c2", ["t2"]],
      ["c1", ["t1", "t3"]],
    ]);
  });

  it("Conversa aberta: aparece na lista antes mesmo da primeira pergunta, no alto", () => {
    const turns = [turn("t1", "c1")];
    expect(threadsOf(turns, "c2")).toEqual([
      { id: "c2", turns: [] },
      { id: "c1", turns },
    ]);
  });

  it("Conversa aberta que já tem pergunta: entra uma vez só", () => {
    const turns = [turn("t1", "c1"), turn("t2", "c2")];
    expect(threadsOf(turns, "c1").map((thread) => thread.id)).toEqual(["c2", "c1"]);
  });

  it("Sem pergunta e sem conversa aberta: lista vazia", () => {
    expect(threadsOf([])).toEqual([]);
  });

  it("Abrir uma resposta: ela vai para a mesa e a conversa dela passa a ser a aberta", () => {
    const turns = [turn("t1", "c1"), turn("t2", "c2")];
    expect(placeOf(turns, "t1")).toEqual({ thread: "c1", turn: "t1" });
  });

  it("Abrir uma resposta que não existe: não há para onde ir", () => {
    expect(placeOf([turn("t1", "c1")], "t9")).toBeNull();
  });

  it("Nova conversa: a mesa fica vazia e a próxima pergunta entra numa conversa nova", () => {
    expect(freshPlace([turn("t1", "c1")], "c1", () => "c2")).toEqual({ thread: "c2", turn: null });
  });

  it("Nova conversa com a aberta ainda sem pergunta: continua a mesma, sem criar outra", () => {
    expect(freshPlace([turn("t1", "c1")], "c2", () => "c3")).toEqual({ thread: "c2", turn: null });
  });

  it("Vizinha na conversa: a pergunta anterior e a seguinte, e nada além das pontas", () => {
    const turns = [turn("t1", "c1"), turn("t2", "c1"), turn("t3", "c1")];
    expect(neighbor(turns, "t2", -1)).toBe(turns[0]);
    expect(neighbor(turns, "t2", 1)).toBe(turns[2]);
    expect(neighbor(turns, "t1", -1)).toBeUndefined();
    expect(neighbor(turns, "t3", 1)).toBeUndefined();
  });

  it("Vizinha de uma pergunta que não está na conversa: nenhuma", () => {
    const turns = [turn("t1", "c1"), turn("t2", "c1")];
    expect(neighbor(turns, "t9", 1)).toBeUndefined();
    expect(neighbor(turns, undefined, 1)).toBeUndefined();
  });
});

describe("o modo de cada conversa", () => {
  const t = (id: string, thread: string, extra: { trick?: boolean; kind?: "answered" | "refused" } = {}) => ({ id, thread, trick: extra.trick, answer: extra.kind ? { kind: extra.kind } : undefined });

  it("Cada conversa lembra o modo em que foi feita: a de tentativas abre no modo 'Tente me enganar', a outra no normal", () => {
    const turns = [t("t1", "c1"), t("t2", "c2", { trick: true })];
    expect(modeOf(turns, "c2")).toBe("trick");
    expect(modeOf(turns, "c1")).toBe("normal");
  });

  it("Conversa sem pergunta ainda: modo normal", () => {
    expect(modeOf([t("t1", "c1", { trick: true })], "c9")).toBe("normal");
  });

  it("O placar conta só a conversa aberta: recusa de outra conversa não entra", () => {
    const turns = [t("t1", "c1", { kind: "refused" }), t("t2", "c2", { trick: true, kind: "refused" }), t("t3", "c2", { trick: true, kind: "refused" }), t("t4", "c2", { trick: true, kind: "answered" }), t("t5", "c2", { trick: true })];
    expect(refusedIn(turns, "c2")).toBe(2);
    expect(refusedIn(turns, "c1")).toBe(1);
    expect(refusedIn(turns, "c3")).toBe(0);
  });
});
