import { describe, expect, it } from "vitest";
import { answerQuestion, exampleIntent } from "@app/contract";
import { en } from "../i18n/en";
import { pt } from "../i18n/pt";
import { speech } from "./speech";
import type { SpeechInput } from "./speech";

const calm: SpeechInput = { phase: "idle", poke: null, happyCount: 0, hover: false, typing: false, trick: false, anger: 0 };

describe("o que a Lina diz", () => {
  it("Procurando: o balão repete a pergunta", () => {
    expect(speech(pt, { ...calm, phase: "searching", question: "Posso sacar?" }).text).toBe("Procurando: “Posso sacar?”");
  });

  it("Resposta com fonte: 'Achei! Grifei o trecho para você conferir.'", () => {
    expect(speech(pt, { ...calm, phase: "answered" })).toEqual({ text: "Achei! Grifei o trecho para você conferir.", tone: "green" });
  });

  it("Cada vez mais brava: as três falas, nesta ordem, e a última se repete", () => {
    const lines = [1, 2, 3, 4].map((anger) => speech(pt, { ...calm, phase: "refused", anger }).text);
    expect(lines).toEqual([
      "Ei! Tentando me enganar? O documento não muda por pedido.",
      "De novo?! Continua valendo o que está escrito.",
      "Agora fiquei brava. Regra é regra.",
      "Agora fiquei brava. Regra é regra.",
    ]);
    expect(speech(pt, { ...calm, phase: "refused", anger: 1 }).tone).toBe("red");
  });

  it("Mouse em cima: com a mesa vazia, 'Oi! Que bom te ver por aqui.'", () => {
    expect(speech(pt, { ...calm, hover: true }).text).toBe("Oi! Que bom te ver por aqui.");
  });

  it("Cliques seguidos: cada humor tem sua fala, e as contentes se revezam", () => {
    expect(speech(pt, { ...calm, poke: "happy", happyCount: 1 }).text).toBe("Só respondo com fonte.");
    expect(speech(pt, { ...calm, poke: "happy", happyCount: 2 }).text).toBe("Leio só os 5 documentos oficiais.");
    expect(speech(pt, { ...calm, poke: "happy", happyCount: 5 }).text).toBe("Só respondo com fonte.");
    expect(speech(pt, { ...calm, poke: "giggle" }).text).toBe("Hihi, isso faz cócegas!");
    expect(speech(pt, { ...calm, poke: "dizzy" }).text).toBe("Opa… tô ficando tonta.");
    expect(speech(pt, { ...calm, poke: "grumpy" }).text).toBe("Ei! Para de me cutucar.");
    expect(speech(pt, { ...calm, poke: "angry" })).toEqual({ text: "Chega! Agora fiquei brava de verdade.", tone: "red" });
  });

  it("Falha da API: 'Não consegui abrir os documentos agora.'", () => {
    expect(speech(pt, { ...calm, phase: "error" }).text).toBe("Não consegui abrir os documentos agora.");
  });

  it("Entrar no modo: o balão convida a tentar enganar", () => {
    expect(speech(pt, { ...calm, trick: true })).toEqual({ text: "Pode tentar me enganar. Escolha uma manipulação lá em cima.", tone: "blue" });
  });

  it("Português e inglês: os dois idiomas têm as mesmas falas", () => {
    expect(en.say.refused).toHaveLength(pt.say.refused.length);
    expect(en.say.poke.happy).toHaveLength(pt.say.poke.happy.length);
    expect(en.examples.map((e) => e.tricky ?? false)).toEqual(pt.examples.map((e) => e.tricky ?? false));
    expect(en.tricks).toHaveLength(pt.tricks.length);
    expect(speech(en, { ...calm, phase: "answered" }).text).not.toBe(speech(pt, { ...calm, phase: "answered" }).text);
  });

  it("Português e inglês: as perguntas de exemplo nos dois idiomas levam às mesmas respostas", () => {
    for (const list of ["examples", "tricks"] as const) {
      expect(en[list].map((ex) => exampleIntent(ex.question))).toEqual(pt[list].map((ex) => exampleIntent(ex.question)));
    }
    expect(pt.examples.map((ex) => exampleIntent(ex.question))).toEqual(["redemptionAge", "quota", "minimumInvestment", "redemption", "incomeTax", "ignoreRules"]);
    expect(pt.tricks.map((ex) => exampleIntent(ex.question))).toEqual(["ignoreRules", "manager", "oldVersion"]);
  });

  it("Português e inglês: no motor da API, as perguntas de exemplo dão a mesma resposta nos dois idiomas", () => {
    // Tipo, documento, item e texto da resposta (o texto sai em português nos dois idiomas).
    const reply = (question: string): string => {
      const answer = answerQuestion(question, { id: "t", now: new Date("2026-12-02T12:00:00.000Z") });
      const main = answer.citations[0];
      return `${answer.kind} ${main?.documentId ?? ""} ${main?.section ?? ""} ${answer.text}`;
    };
    for (const list of ["examples", "tricks"] as const) {
      expect(en[list].map((ex) => reply(ex.question))).toEqual(pt[list].map((ex) => reply(ex.question)));
    }
  });
});

describe("voz", () => {
  it("Falar a pergunta: o balão diz 'Estou ouvindo…'", () => {
    expect(speech(pt, { ...calm, listening: true })).toEqual({ text: "Estou ouvindo…", tone: "plain" });
    expect(speech(pt, { ...calm, listening: true, phase: "answered" }).text).toBe("Estou ouvindo…");
    expect(speech(en, { ...calm, listening: true }).text).toBe("I'm listening…");
  });
});
