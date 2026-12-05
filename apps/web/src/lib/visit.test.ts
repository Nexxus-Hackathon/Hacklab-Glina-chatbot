import { describe, expect, it } from "vitest";
import type { Answer } from "@app/contract";
import { VISIT_KEY, VISIT_MAX_AGE_MS, VISIT_VERSION, highestCounter, keepBase, loadVisit, readVisit, saveVisit, writeVisit } from "./visit";
import type { VisitState } from "./visit";

const NOW = new Date("2026-12-05T12:00:00Z");

const answer = (id: string, extra: Partial<Answer> = {}): Answer => ({
  id,
  question: "Qual é o prazo do resgate?",
  kind: "answered",
  text: "30 dias.",
  citations: [{ documentId: "regulamento-v2", documentTitle: "Regulamento", version: "v2", validFrom: "2026-10-01", section: "7.2", quote: "O pedido de resgate..." }],
  createdAt: "2026-12-05T11:00:00Z",
  meta: { origin: "rule", baseVersion: "base-a" },
  ...extra,
});

const state = (): VisitState => ({
  turns: [
    { id: "t1", thread: "c1", question: "Qual é o prazo do resgate?", status: "done", answer: answer("a1") },
    { id: "t2", thread: "c1", question: "Qual a taxa?", status: "done", answer: answer("a2", { question: "Qual a taxa?" }) },
  ],
  place: { thread: "c1", turn: "t2" },
  feedback: { t1: "up" },
  handoffs: { t2: { status: "done", protocol: "LINA-ABC123" } },
});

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

describe("conversas guardadas no navegador", () => {
  it("Atualizar a página traz a conversa de volta: o que foi gravado volta igual, com a conversa aberta e a resposta na mesa", () => {
    const raw = writeVisit(state(), NOW);
    expect(readVisit(raw, NOW)).toEqual(state());
  });

  it("O joinha e o protocolo voltam juntos", () => {
    const back = readVisit(writeVisit(state(), NOW), NOW);
    expect(back?.feedback).toEqual({ t1: "up" });
    expect(back?.handoffs).toEqual({ t2: { status: "done", protocol: "LINA-ABC123" } });
  });

  it("Pergunta que estava em busca vira erro, não some", () => {
    const visit = state();
    visit.turns.push({ id: "t3", thread: "c1", question: "E o imposto?", status: "pending" });
    const back = readVisit(writeVisit(visit, NOW), NOW);
    expect(back?.turns[2]).toEqual({ id: "t3", thread: "c1", question: "E o imposto?", status: "error" });
  });

  it("Atendimento que estava chamando ou falhou não é guardado: só o protocolo", () => {
    const visit = state();
    visit.handoffs = { t1: { status: "pending" }, t2: { status: "error" } };
    expect(readVisit(writeVisit(visit, NOW), NOW)?.handoffs).toEqual({});
  });

  it("Joinha e atendimento de pergunta que não existe mais não são guardados", () => {
    const visit = state();
    visit.feedback = { t1: "up", t9: "down" };
    visit.handoffs = { t2: { status: "done", protocol: "LINA-ABC123" }, t9: { status: "done", protocol: "LINA-ZZZ" } };
    const back = readVisit(writeVisit(visit, NOW), NOW);
    expect(back?.feedback).toEqual({ t1: "up" });
    expect(back?.handoffs).toEqual({ t2: { status: "done", protocol: "LINA-ABC123" } });
  });

  it("Conversa velha some: mais de 7 dias depois da gravação, nada volta", () => {
    const raw = writeVisit(state(), NOW);
    const later = new Date(NOW.getTime() + VISIT_MAX_AGE_MS + 1);
    expect(readVisit(raw, later)).toBeNull();
    expect(readVisit(raw, new Date(NOW.getTime() + VISIT_MAX_AGE_MS - 1))).not.toBeNull();
  });

  it("Guardado que não bate com o formato é ignorado: texto solto, JSON de outra versão ou pergunta sem os campos", () => {
    expect(readVisit(null, NOW)).toBeNull();
    expect(readVisit("", NOW)).toBeNull();
    expect(readVisit("{não é json", NOW)).toBeNull();
    expect(readVisit(JSON.stringify({ version: VISIT_VERSION + 1, savedAt: NOW.toISOString(), state: state() }), NOW)).toBeNull();
    const broken = JSON.parse(writeVisit(state(), NOW)) as { state: { turns: unknown[] } };
    broken.state.turns[0] = { id: "t1", thread: "c1" };
    expect(readVisit(JSON.stringify(broken), NOW)).toBeNull();
    const badCitation = JSON.parse(writeVisit(state(), NOW)) as { state: { turns: { answer: { citations: unknown[] } }[] } };
    badCitation.state.turns[0].answer.citations[0] = { section: "7.2" };
    expect(readVisit(JSON.stringify(badCitation), NOW)).toBeNull();
  });

  it("Resposta na mesa que não está na lista: a mesa fica vazia, a conversa aberta continua", () => {
    const visit = state();
    visit.place = { thread: "c1", turn: "t7" };
    expect(readVisit(writeVisit(visit, NOW), NOW)?.place).toEqual({ thread: "c1", turn: null });
  });

  it("Nada guardado quando não há pergunta: a chave sai do armazenamento", () => {
    const store = fakeStorage({ [VISIT_KEY]: writeVisit(state(), NOW) });
    saveVisit({ turns: [], place: { thread: "c1", turn: null }, feedback: {}, handoffs: {} }, NOW, store);
    expect(store.data.has(VISIT_KEY)).toBe(false);
  });

  it("Gravar e ler pelo armazenamento", () => {
    const store = fakeStorage();
    saveVisit(state(), NOW, store);
    expect(loadVisit(NOW, store)).toEqual(state());
  });

  it("Navegador sem storage não quebra a tela: ler devolve vazio e gravar não lança", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadVisit(NOW, broken)).toBeNull();
    expect(() => saveVisit(state(), NOW, broken)).not.toThrow();
    expect(loadVisit(NOW, null)).toBeNull();
    expect(() => saveVisit(state(), NOW, null)).not.toThrow();
  });

  it("Base de documentos nova apaga o que foi guardado: só fica a resposta que acabou de chegar", () => {
    const turns = [...state().turns, { id: "t3", thread: "c2", question: "Quantas cotas?", status: "done" as const, answer: answer("a3", { meta: { origin: "rule", baseVersion: "base-b" } }) }];
    expect(keepBase(turns, "base-b").map((turn) => turn.id)).toEqual(["t3"]);
  });

  it("Base igual, resposta sem versão ou pergunta sem resposta: nada é apagado", () => {
    const turns = [...state().turns, { id: "t3", thread: "c1", question: "E o imposto?", status: "error" as const }];
    expect(keepBase(turns, "base-a")).toBe(turns);
    expect(keepBase(turns, undefined)).toBe(turns);
    const noVersion = [{ id: "t1", thread: "c1", question: "Oi", status: "done" as const, answer: answer("a1", { meta: undefined }) }];
    expect(keepBase(noVersion, "base-b")).toBe(noVersion);
  });

  it("Tudo isso volta ao atualizar a página: a pergunta feita no modo 'Tente me enganar' volta marcada, e marca que não é verdadeiro cai", () => {
    const visit = state();
    visit.turns[1] = { ...visit.turns[1], trick: true };
    const back = readVisit(writeVisit(visit, NOW), NOW);
    expect(back?.turns.map((turn) => turn.trick)).toEqual([undefined, true]);
    const odd = JSON.parse(writeVisit(visit, NOW)) as { state: { turns: { trick?: unknown }[] } };
    odd.state.turns[1].trick = "sim";
    expect(readVisit(JSON.stringify(odd), NOW)?.turns[1].trick).toBeUndefined();
  });

  it("Os contadores de id continuam de onde pararam: a próxima pergunta não repete um id guardado", () => {
    expect(highestCounter(["t1", "t12", "t3"], "t")).toBe(12);
    expect(highestCounter(["c2", "t40", "x"], "c")).toBe(2);
    expect(highestCounter([], "t")).toBe(0);
  });
});
