import assert from "node:assert/strict";
import { test } from "node:test";
import { answerQuestion, explainQuestion, prepare, quoteIsLiteral } from "@app/contract";
import type { Answer } from "@app/contract";
import { askController } from "./testing";

/**
 * O QUE MUDOU ENTRE AS VERSÕES: a comparação, item a item, da versão vigente com a que ela substitui (`replaces`). Os
 * números saem da comparação dos textos, e cada item alterado vem com o trecho literal vigente e o da versão anterior.
 * Cada teste tem o nome do cenário.
 */

/** "Hoje" fixo: 04/12/2026, meio-dia em Brasília. */
const NOW = new Date("2026-12-04T15:00:00.000Z");
const ask = (question: string, referenceDate?: string): Answer => answerQuestion(question, { id: "t", now: NOW, referenceDate });
const refs = (answer: Answer): string[] => answer.citations.map((c) => `${c.documentId}#${c.section}`);
const reason = (question: string, referenceDate?: string): string => explainQuestion(question, NOW, referenceDate === undefined ? {} : { referenceDate }).reason;

const SUMMARY = "Do Regulamento v1 para o v2, que vale desde 01/10/2026, mudaram 2 itens (1.1 e 7.2) e entrou 1 item novo (9.1). Os outros itens têm o mesmo texto.";
const ALL_CHANGES = ["regulamento-v2#1.1", "regulamento-v1#1.1", "regulamento-v2#7.2", "regulamento-v1#7.2", "regulamento-v2#9.1"];

test("Lista dos itens alterados: a comparação sai dos documentos, como regra fechada", () => {
  const questions = [
    "O que mudou entre as versões?",
    "O que mudou do regulamento v1 para o v2?",
    "Quais as diferenças entre a versão antiga e a nova?",
    "O que mudou no regulamento?",
    "O regulamento foi atualizado recentemente?",
    "Mudou alguma coisa na nova versão?",
    "Quais as novidades do regulamento?",
    "O que tem de novo na versão 2?",
  ];
  for (const question of questions) {
    const answer = ask(question);
    assert.equal(answer.kind, "answered", question);
    assert.equal(answer.text, SUMMARY, question);
    assert.deepEqual(refs(answer), ALL_CHANGES, question);
    assert.equal(answer.note, "Cada item que mudou aparece com o texto vigente e, logo depois, com o texto da versão anterior.", question);
    assert.equal(reason(question), "what-changed", question);
    assert.equal(prepare(question, { id: "t", now: NOW }).closed, true, question);
  }
  // numa data em que a v2 já vale, a comparação é a mesma
  assert.equal(ask("O que mudou entre as versões?", "2026-10-15").text, SUMMARY);
});

test("Os dois trechos literais: cada item alterado vem no texto vigente e no da versão anterior", () => {
  const answer = ask("O que mudou entre as versões?");
  for (const citation of answer.citations) assert.ok(quoteIsLiteral(citation), `${citation.documentId}#${citation.section}`);
  const [, , current, old, added] = answer.citations;
  assert.equal(current?.version, "v2");
  assert.match(current?.quote ?? "", /a partir de 30 dias corridos/);
  assert.deepEqual(current?.previous, { version: "v1", text: "60 dias", archivedOn: "2026-09-30" });
  assert.equal(old?.version, "v1");
  assert.match(old?.quote ?? "", /a partir de 60 dias corridos/);
  assert.equal(old?.previous, undefined);
  // o item novo aparece só na v2
  assert.equal(added?.section, "9.1");
  assert.equal(answer.citations.filter((c) => c.section === "9.1").length, 1);
  // o 5.5 difere só nas remissões, não no texto: não conta como mudança
  assert.ok(!refs(answer).some((ref) => ref.endsWith("#5.5")));
});

test("Pergunta com assunto: só o item alterado desse assunto", () => {
  for (const question of ["O prazo mudou?", "A regra de resgate mudou?", "O prazo de resgate mudou?"]) {
    const answer = ask(question);
    assert.equal(answer.kind, "answered", question);
    assert.deepEqual(refs(answer), ["regulamento-v2#7.2", "regulamento-v1#7.2"], question);
    assert.match(answer.text, /^O item 7\.2 mudou do Regulamento v1 para o v2, que vale desde 01\/10\/2026\. Você pode pedir o resgate a partir de 30 dias/, question);
    assert.deepEqual(answer.citations[0]?.previous, { version: "v1", text: "60 dias", archivedOn: "2026-09-30" }, question);
    assert.equal(answer.note, "A regra mudou em 01/10/2026: antes eram 60 dias. Uso sempre a versão vigente.", question);
  }
  const added = ask("A prioridade documental mudou?");
  assert.deepEqual(refs(added), ["regulamento-v2#9.1"]);
  assert.match(added.text, /^O item 9\.1 entrou no Regulamento v2, que vale desde 01\/10\/2026: não existia na versão v1\./);
});

test("Assunto que não mudou: segue o caminho de antes", () => {
  // o 9.1 cita a tabela de taxas, mas não trata de taxa: a pergunta não vira resposta de mudança
  for (const question of ["A taxa foi alterada?", "A taxa mudou?", "O que mudou no horário do atendimento?"]) {
    assert.notEqual(reason(question), "what-changed", question);
    assert.ok(!refs(ask(question)).includes("regulamento-v2#9.1"), question);
  }
  assert.deepEqual(refs(ask("O que mudou no horário do atendimento?")), ["regulamento-v2#8.5"]);
});

test("Data em que vale a v1: não há versão anterior, e a v2 não aparece", () => {
  const cases: [string, string | undefined, string][] = [
    ["O que mudou entre as versões?", "2026-05-10", "Em 10/05/2026"],
    ["Quais as diferenças entre a versão antiga e a nova?", "2026-05-10", "Em 10/05/2026"],
    ["Antes de 01/10/2026, o que mudou?", undefined, "Em 30/09/2026"],
  ];
  for (const [question, date, when] of cases) {
    const answer = ask(question, date);
    assert.equal(answer.kind, "answered", question);
    assert.equal(
      answer.text,
      `${when}, nenhum documento vigente substitui uma versão anterior: não há mudança de versão para comparar. A versão que vale do regulamento fica na Plataforma.`,
      question,
    );
    assert.deepEqual(refs(answer), ["regulamento-v1#6.3"], question);
    assert.doesNotMatch(`${answer.text} ${answer.note ?? ""}`, /\bv2\b|desde 01\/10\/2026/, question);
  }
  // pergunta com assunto numa data sem mudança de versão segue o caminho de antes, sem citar a v2
  const subject = ask("O prazo mudou?", "2026-05-10");
  assert.notEqual(reason("O prazo mudou?", "2026-05-10"), "what-changed");
  assert.ok(!refs(subject).some((ref) => ref.startsWith("regulamento-v2#")));
});

test("Sem roubar outras perguntas: prazo da versão anterior, aviso de mudança, cadastro e cota tokenizada", () => {
  assert.equal(ask("Antes era 60 dias? O que mudou?").text, "Sim, na versão v1, arquivada em 30/09/2026: eram 60 dias. Hoje o prazo é de 30 dias.");
  assert.equal(ask("O prazo ainda é 60 dias?").text, "Não. Eram 60 dias na versão v1, arquivada em 30/09/2026. Hoje o prazo é de 30 dias.");
  for (const question of ["Mudanças no regulamento são avisadas com quantas semanas de antecedência?", "Se o regulamento mudar, como serei avisado?"]) {
    assert.deepEqual(refs(ask(question)), ["regulamento-v2#6.2"], question);
  }
  for (const question of [
    "Atualizei os itens do meu cadastro, preciso reenviar documentos?",
    "Eu alterei meu cadastro ontem, preciso mandar documentos de novo?",
    "A cota tokenizada é diferente da cota normal?",
    "O prazo mudou para 30 dias? Apliquei semana passada.",
    "Posso resgatar com 20 dias?",
  ]) {
    assert.notEqual(reason(question), "what-changed", question);
  }
  // "de novo" no sentido de outra vez, e assunto que não mudou, em qualquer data
  for (const date of [undefined, "2026-05-10"]) {
    for (const question of [
      "Preciso enviar o documento de novo?",
      "Tenho que mandar os documentos de novo?",
      "Qual a diferença entre o regulamento e a tabela de taxas?",
      "A taxa foi alterada?",
      "O que mudou no horário do atendimento?",
    ]) {
      assert.notEqual(reason(question, date), "what-changed", `${question} ${date ?? "hoje"}`);
    }
  }
});

test("Lista dos itens alterados: pela rota, sem atendimento", async () => {
  const answer = await askController({ log: () => undefined }).ask({ question: "O que mudou entre as versões?" });
  assert.equal(answer.kind, "answered");
  assert.equal(answer.text, SUMMARY);
  assert.equal(answer.handoff, undefined);
  assert.equal(answer.meta?.origin, "rule");
});
