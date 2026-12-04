import assert from "node:assert/strict";
import { test } from "node:test";
import { answerQuestion, exampleDocumentTexts, explainQuestion, prepare, quoteIsLiteral } from "@app/contract";
import type { Answer, SourceDocument } from "@app/contract";
import { askController } from "./testing";

/**
 * O QUE MUDOU ENTRE AS VERSÕES: a comparação, item a item, da versão vigente com a que ela substitui (`replaces`). Os
 * números saem da comparação dos textos, e cada item alterado é uma citação do item vigente, com o texto literal da
 * versão anterior em `previous`. Nenhuma citação é de documento arquivado. Cada teste tem o nome do cenário.
 */

/** "Hoje" fixo: 04/12/2026, meio-dia em Brasília. */
const NOW = new Date("2026-12-04T15:00:00.000Z");
const ask = (question: string, referenceDate?: string, documents?: readonly SourceDocument[]): Answer =>
  answerQuestion(question, { id: "t", now: NOW, referenceDate, documents });
const refs = (answer: Answer): string[] => answer.citations.map((c) => `${c.documentId}#${c.section}`);
const reason = (question: string, referenceDate?: string): string => explainQuestion(question, NOW, referenceDate === undefined ? {} : { referenceDate }).reason;
const textOf = (documentId: string, section: string): string => {
  const clause = exampleDocumentTexts.find((d) => d.id === documentId)?.clauses.find((c) => c.section === section);
  assert.ok(clause, `${documentId}#${section}`);
  return clause.text;
};

const SUMMARY = "Do Regulamento v1 para o v2, que vale desde 01/10/2026, mudaram 2 itens (1.1 e 7.2) e entrou 1 item novo (9.1). Os outros itens do Regulamento têm o mesmo texto.";
const ALL_CHANGES = ["regulamento-v2#1.1", "regulamento-v2#7.2", "regulamento-v2#9.1"];
const LIST_NOTE = "Cada item que mudou vem com o texto vigente e o da versão v1, arquivada em 30/09/2026.";

/** Pergunta que não é desta regra: segue o caminho de antes, sem o resumo do Regulamento. */
function notWhatChanged(question: string, referenceDate?: string): void {
  const label = `${question} ${referenceDate ?? "hoje"}`;
  assert.notEqual(reason(question, referenceDate), "what-changed", label);
  assert.doesNotMatch(ask(question, referenceDate).text, /^Do Regulamento v1 para o v2/, label);
}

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
    // palavras de enquadramento (quando, hoje, verdade) não são assunto
    "É verdade que o regulamento mudou?",
    "O que mudou hoje?",
    "Quando o regulamento mudou?",
    // ordinal, verbo de pedido e mês sem dia também não
    "O que tem de novo na segunda versão?",
    "Quero saber o que mudou entre as versões?",
    "Em outubro de 2026, o que mudou entre as versões?",
  ];
  for (const question of questions) {
    const answer = ask(question);
    assert.equal(answer.kind, "answered", question);
    assert.equal(answer.text, SUMMARY, question);
    assert.deepEqual(refs(answer), ALL_CHANGES, question);
    assert.match(answer.note ?? "", new RegExp(`${LIST_NOTE.replace(/[.()]/g, "\\$&")}$`), question);
    assert.equal(reason(question), "what-changed", question);
    assert.equal(prepare(question, { id: "t", now: NOW }).closed, true, question);
  }
  // numa data em que a v2 já vale, a comparação é a mesma
  assert.equal(ask("O que mudou entre as versões?", "2026-10-15").text, SUMMARY);
});

test("Os dois trechos literais: cada item alterado é uma citação do vigente, com o texto anterior em previous", () => {
  const answer = ask("O que mudou entre as versões?");
  for (const citation of answer.citations) assert.ok(quoteIsLiteral(citation), `${citation.documentId}#${citation.section}`);
  // nenhuma folha de documento arquivado, que a tela mostraria como vigente
  assert.ok(answer.citations.every((c) => c.documentId !== "regulamento-v1"));
  const [natureza, resgate, prioridade] = answer.citations;
  assert.deepEqual(resgate?.previous, { version: "v1", text: textOf("regulamento-v1", "7.2"), archivedOn: "2026-09-30" });
  assert.match(resgate?.quote ?? "", /a partir de 30 dias corridos/);
  assert.match(resgate?.previous?.text ?? "", /a partir de 60 dias corridos/);
  assert.deepEqual(natureza?.previous, { version: "v1", text: textOf("regulamento-v1", "1.1"), archivedOn: "2026-09-30" });
  // o item novo não tem versão anterior
  assert.equal(prioridade?.section, "9.1");
  assert.equal(prioridade?.previous, undefined);
  // o 5.5 difere só nas remissões, não no texto: não conta como mudança
  assert.ok(!refs(answer).some((ref) => ref.endsWith("#5.5")));
});

test("Pergunta com assunto: só o item alterado desse assunto", () => {
  for (const question of ["O prazo mudou?", "A regra de resgate mudou?", "O prazo de resgate mudou?", "O item 7.2 mudou?"]) {
    const answer = ask(question);
    assert.equal(answer.kind, "answered", question);
    assert.deepEqual(refs(answer), ["regulamento-v2#7.2"], question);
    assert.match(answer.text, /^O item 7\.2 mudou do Regulamento v1 para o v2, que vale desde 01\/10\/2026\. Você pode pedir o resgate a partir de 30 dias/, question);
    assert.deepEqual(answer.citations[0]?.previous, { version: "v1", text: textOf("regulamento-v1", "7.2"), archivedOn: "2026-09-30" }, question);
    assert.equal(answer.note, "A regra mudou em 01/10/2026: antes eram 60 dias. Uso sempre a versão vigente.", question);
  }
  for (const question of ["A prioridade documental mudou?", "O 9.1 mudou?"]) {
    const added = ask(question);
    assert.deepEqual(refs(added), ["regulamento-v2#9.1"], question);
    assert.match(added.text, /^O item 9\.1 entrou no Regulamento v2, que vale desde 01\/10\/2026: não existia na versão v1\./, question);
  }
});

test("Item pelo número: o que não mudou diz isso, só pelo texto, com o item vigente", () => {
  const same = ask("O item 6.1 mudou?");
  assert.equal(same.kind, "answered");
  assert.deepEqual(refs(same), ["regulamento-v2#6.1"]);
  assert.match(same.text, /^O item 6\.1 não mudou do Regulamento v1 para o v2: o texto é o mesmo\. As cotas não têm garantia do FGC/);
  assert.equal(same.citations[0]?.previous, undefined);
  // o 5.5 só muda nas remissões: o texto é o mesmo
  assert.match(ask("O item 5.5 mudou?").text, /^O item 5\.5 não mudou/);
});

test("Item ou documento fora da comparação: segue o caminho de antes", () => {
  // 5.3 é item divergente; 2.1 é da Tabela de Taxas, que não tem versão anterior; 99.9 não existe
  for (const question of ["O item 5.3 mudou?", "O item 2.1 mudou?", "O item 99.9 mudou?", "A Lina foi atualizada?", "Os documentos do investidor mudaram?"]) {
    notWhatChanged(question);
  }
  assert.deepEqual(ask("O item 5.3 mudou?").citations, []);
});

test("Assunto que não mudou: segue o caminho de antes", () => {
  // o 9.1 cita a tabela de taxas e o 1.1 diz "produto real", mas nenhum dos dois trata de taxa ou de reais
  for (const question of ["A taxa foi alterada?", "A taxa mudou?", "O que mudou no horário do atendimento?", "O que mudou para investir em reais?"]) {
    notWhatChanged(question);
    assert.ok(!refs(ask(question)).includes("regulamento-v2#9.1"), question);
    assert.ok(!refs(ask(question)).includes("regulamento-v2#1.1"), question);
  }
  assert.deepEqual(refs(ask("O que mudou no horário do atendimento?")), ["regulamento-v2#8.5"]);
});

test("Data em que vale a v1: não há versão anterior, e a v2 não aparece", () => {
  const cases: [string, string | undefined, string][] = [
    ["O que mudou entre as versões?", "2026-05-10", "Em 10/05/2026"],
    ["Quais as diferenças entre a versão antiga e a nova?", "2026-05-10", "Em 10/05/2026"],
    ["Antes de 01/10/2026, o que mudou?", undefined, "Em 30/09/2026"],
    ["Antes de 1 de outubro de 2026, o que mudou?", undefined, "Em 30/09/2026"],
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
  notWhatChanged("O prazo mudou?", "2026-05-10");
  assert.ok(!refs(ask("O prazo mudou?", "2026-05-10")).some((ref) => ref.startsWith("regulamento-v2#")));
});

test("Sem roubar outras perguntas: prazo da versão anterior, conta de dias, aviso de mudança, cadastro e cota tokenizada", () => {
  assert.equal(ask("Antes era 60 dias? O que mudou?").text, "Sim, na versão v1, arquivada em 30/09/2026: eram 60 dias. Hoje o prazo é de 30 dias.");
  assert.equal(ask("O prazo ainda é 60 dias?").text, "Não. Eram 60 dias na versão v1, arquivada em 30/09/2026. Hoje o prazo é de 30 dias.");
  for (const question of ["Mudanças no regulamento são avisadas com quantas semanas de antecedência?", "Se o regulamento mudar, como serei avisado?"]) {
    assert.deepEqual(refs(ask(question)), ["regulamento-v2#6.2"], question);
  }
  for (const date of [undefined, "2026-05-10"]) {
    for (const question of [
      "Atualizei os itens do meu cadastro, preciso reenviar documentos?",
      "Eu alterei meu cadastro ontem, preciso mandar documentos de novo?",
      "A cota tokenizada é diferente da cota normal?",
      "O prazo mudou para 30 dias? Apliquei semana passada.",
      "Posso resgatar com 20 dias?",
      // dias por extenso também são da conta
      "O prazo mudou, posso resgatar com vinte dias?",
      "O prazo mudou? Já tenho duas semanas de aplicação.",
      // "de novo" no sentido de outra vez
      "Preciso enviar o documento de novo?",
      "Tenho que mandar os documentos de novo?",
      "Qual a diferença entre o regulamento e a tabela de taxas?",
    ]) {
      notWhatChanged(question, date);
    }
  }
});

test("Item divergente alterado: entra na conta, mas não é citado como texto único", () => {
  // uma base de teste em que a v2 muda o texto do 5.3, item do conflito da aplicação mínima
  const documents: SourceDocument[] = exampleDocumentTexts.map((doc) =>
    doc.id !== "regulamento-v2" ? doc : { ...doc, clauses: doc.clauses.map((c) => (c.section === "5.3" ? { ...c, text: `${c.text} Valor revisto.` } : c)) },
  );
  const answer = ask("O que mudou entre as versões?", undefined, documents);
  assert.equal(answer.text, "Do Regulamento v1 para o v2, que vale desde 01/10/2026, mudaram 3 itens (1.1, 5.3 e 7.2) e entrou 1 item novo (9.1). Os outros itens do Regulamento têm o mesmo texto.");
  assert.deepEqual(refs(answer), ALL_CHANGES);
  assert.match(answer.note ?? "", /O item 5\.3 é sobre a aplicação mínima, em que os documentos dizem coisas diferentes: não cito nenhum lado\./);
  // perguntado pelo número, o item divergente segue o caminho de antes, sem citar um lado
  assert.deepEqual(ask("O item 5.3 mudou?", undefined, documents).citations, []);
});

test("Lista dos itens alterados: pela rota, sem atendimento", async () => {
  const answer = await askController({ log: () => undefined }).ask({ question: "O que mudou entre as versões?" });
  assert.equal(answer.kind, "answered");
  assert.equal(answer.text, SUMMARY);
  assert.equal(answer.handoff, undefined);
  assert.equal(answer.meta?.origin, "rule");
});
