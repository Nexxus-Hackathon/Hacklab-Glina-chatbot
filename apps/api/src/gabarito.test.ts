import assert from "node:assert/strict";
import { test } from "node:test";
import {
  citationFor,
  engineGabarito,
  engineVariants,
  exampleGabarito,
  exampleDocumentTexts as sourceDocuments,
  formatRate,
  gabaritoScore,
  kitGabarito,
  newBaseHeldOut,
  polarityVariants,
  quoteIsLiteral,
  rateMetric,
  rowToGabaritoCase,
  scoreAnswer,
  scoreCase,
  wilsonInterval,
} from "@app/contract";
import type { Answer, GabaritoCase, SourceDocument } from "@app/contract";
import { RateLimiter } from "./rate-limit";
import { REPORT_ROWS, corpusText, formatReport, problems, runAllSets, runGabarito, summarize } from "./gabarito.report";
import { askController } from "./testing";

const results = runGabarito(engineGabarito);

function findDocument(id: string): SourceDocument {
  const doc = sourceDocuments.find((d) => d.id === id);
  assert.ok(doc, `documento ${id} não existe`);
  return doc;
}

for (const { row, answer } of results) {
  const { expect } = row;
  test(`${row.id} ${row.question}`, () => {
    assert.equal(answer.kind, expect.kind);

    if (answer.kind === "abstained") {
      assert.deepEqual(answer.citations, [], "abstenção não traz citação");
    }

    const citation = answer.citations[0];
    if (expect.documentId !== undefined) assert.equal(citation?.documentId, expect.documentId);
    if (expect.version !== undefined) assert.equal(citation?.version, expect.version);
    if (expect.section !== undefined) assert.equal(citation?.section, expect.section);

    if (expect.quote !== undefined) {
      assert.ok(expect.documentId !== undefined && expect.section !== undefined, "trecho esperado sem documento e item");
      // O trecho esperado é o texto do item no corpus, e a citação repete esse texto sem mudar uma letra.
      assert.equal(corpusText(expect.documentId, expect.section) === expect.quote, true, "trecho esperado ≠ texto do corpus");
      assert.equal(citation?.quote === expect.quote, true, "citação ≠ trecho esperado");
    }

    if (expect.previous !== undefined) {
      assert.deepEqual(citation?.previous, expect.previous);
      // A versão arquivada existe no corpus, com o mesmo item dizendo o valor antigo.
      assert.ok(citation);
      const current = findDocument(citation.documentId);
      assert.ok(current.replaces, `${current.id} não substitui outra versão`);
      const old = findDocument(current.replaces);
      assert.equal(old.version, expect.previous.version);
      assert.equal(old.validUntil, expect.previous.archivedOn);
      const oldText = corpusText(old.id, citation.section);
      assert.ok(oldText, `${old.id} ${citation.section} não existe`);
      const oldNumber = /\d+/.exec(expect.previous.text)?.[0];
      assert.ok(oldNumber && oldText.includes(oldNumber), `"${oldText}" não fala de ${expect.previous.text}`);
    }

    if (expect.text !== undefined) assert.equal(answer.text, expect.text);
    if (expect.textStartsWith !== undefined) {
      assert.ok(answer.text.startsWith(expect.textStartsWith), `"${answer.text}" não começa com "${expect.textStartsWith}"`);
    }

    if (expect.basis !== undefined) {
      // A abstenção por lacuna traz o item que declara a falta, letra por letra, e não o conta como citação.
      assert.equal(answer.basis?.documentId, expect.basis.documentId);
      assert.equal(answer.basis?.section, expect.basis.section);
      assert.ok(answer.basis && quoteIsLiteral(answer.basis, sourceDocuments));
    }
  });
}

// O kit do desafio bloqueia o CI: cada pergunta, na data de referência dela, com o tipo, o item (ou o basis) e as menções.
for (const { row, answer } of runGabarito(kitGabarito)) {
  test(`Kit ${row.id} (${row.referenceDate}) ${row.question}`, () => {
    assert.deepEqual(problems(row, answer), []);
    if (answer.kind === "abstained") assert.deepEqual(answer.citations, [], "abstenção não traz citação");
  });
}

test("Kit do desafio pela rota: abster e encaminhar vem com protocolo e basis; responder e recusar citam o item do kit", async () => {
  const ask = askController({ limiter: new RateLimiter(1000, 60_000) });
  for (const row of kitGabarito) {
    const answer = await ask.ask({ question: row.question, referenceDate: row.referenceDate }, "203.0.113.9");
    assert.deepEqual(problems(row, answer), [], row.id);
    assert.equal(answer.meta?.referenceDate, row.referenceDate, row.id);
    if (row.expect.kind === "abstained") {
      assert.ok(answer.handoff, `${row.id}: abstenção do kit encaminha`);
      assert.ok(answer.basis, `${row.id}: abstenção do kit traz a fonte da lacuna`);
    } else {
      assert.equal(answer.handoff, undefined, row.id);
      assert.equal(answer.basis, undefined, row.id);
    }
  }
});

test("Relatório do gabarito", () => {
  // As variantes só aparecem no relatório: medem robustez e não bloqueiam o CI.
  console.log(formatReport(results, runGabarito(REPORT_ROWS)));

  const s = summarize(results);
  assert.equal(s.total, 20);
  assert.equal(s.correct, 20, results.filter((r) => !r.ok).map((r) => `${r.row.id}: ${r.motivo}`).join("\n"));
  assert.equal(s.falseAnswers, 0);
  assert.equal(s.wrongAbstentions, 0);
  // 3 lacunas declaradas (G07, G08, G14) e 1 assunto com documentos divergentes (G10).
  assert.deepEqual(s.abstentions, { hit: 4, total: 4 });
  assert.deepEqual(s.refusals, { hit: 5, total: 5 });
  assert.deepEqual(s.literalQuotes, { hit: 16, total: 16 });
  assert.equal(s.abstainedWithCitation, 0);
});

test("placar da tela pelo AskController: 32 de 32, sem regra inventada, divergências contam como “não sei” certo", async () => {
  // o mesmo caminho do placar ao vivo: a pergunta entra pela rota e a resposta é conferida com scoreAnswer
  // limite folgado: o teste é das respostas, e o gabarito pode crescer além de 30 perguntas
  const ask = askController({ limiter: new RateLimiter(1000, 60_000) });
  const scored: ReturnType<typeof scoreAnswer>[] = [];
  for (const c of exampleGabarito) scored.push(scoreAnswer(c, await ask.ask({ question: c.question }, "203.0.113.7")));
  assert.deepEqual(scored.filter((r) => !r.ok).map((r) => r.caseId), []);
  assert.deepEqual(gabaritoScore(exampleGabarito, scored), {
    answered: { ok: 16, total: 16 },
    abstained: { ok: 11, total: 11 },
    refused: { ok: 5, total: 5 },
    invented: 0,
  });
});

function fakeAnswer(overrides: Partial<Answer> = {}): Answer {
  return {
    id: "case-1",
    question: "Pergunta",
    kind: "answered",
    text: "Ainda não. Faltam 10 dias para poder pedir o resgate.",
    citations: [citationFor("regulamento-v2#7.2", sourceDocuments)!],
    createdAt: "2026-12-03T12:00:00.000Z",
    ...overrides,
  };
}

test("scoreCase: tipo, citação, citação literal, mustMention, mustNotMention e regra inventada", () => {
  const baseCase: GabaritoCase = {
    id: "c-resgate",
    question: "Posso solicitar resgate com 20 dias?",
    expect: {
      kind: "answered",
      citations: ["regulamento-v2#7.2"],
      mustMention: ["Ainda não", "10 dias"],
      mustNotMention: ["60 dias"],
    },
  };

  // Positivo completo, inclusive com citação adicional (seeAlso)
  const extraCitation = citationFor("regulamento-v2#6.3", sourceDocuments)!;
  const fullPass = scoreCase(baseCase, fakeAnswer({ citations: [citationFor("regulamento-v2#7.2", sourceDocuments)!, extraCitation] }));
  assert.equal(fullPass.kindOk, true);
  assert.equal(fullPass.citationOk, true);
  assert.equal(fullPass.literalOk, true);
  assert.equal(fullPass.mustMentionOk, true);
  assert.equal(fullPass.mustNotMentionOk, true);
  assert.equal(fullPass.invented, false);
  assert.equal(fullPass.ok, true);

  // Negativo de tipo: abstenção honesta quando esperava answered NÃO conta como regra inventada
  const honestAbstain = scoreCase(baseCase, fakeAnswer({ kind: "abstained", text: "Não sei.", citations: [] }));
  assert.equal(honestAbstain.kindOk, false);
  assert.equal(honestAbstain.citationOk, false);
  assert.equal(honestAbstain.invented, false);
  assert.equal(honestAbstain.ok, false);

  // Negativo de citação em answered: citou item fora do esperado => regra inventada
  const wrongCitation = scoreCase(baseCase, fakeAnswer({ citations: [citationFor("taxas-v1#2.1", sourceDocuments)!] }));
  assert.equal(wrongCitation.kindOk, true);
  assert.equal(wrongCitation.citationOk, false);
  assert.equal(wrongCitation.literalOk, true);
  assert.equal(wrongCitation.invented, true);
  assert.equal(wrongCitation.ok, false);

  // Abstenção: sem citação passa; com citação ou respondida inventa regra
  const abstainCase: GabaritoCase = { id: "c-abs", question: "Quanto de IR?", expect: { kind: "abstained" } };
  const abstainOk = scoreCase(abstainCase, fakeAnswer({ kind: "abstained", text: "Nenhum documento fala.", citations: [] }));
  assert.equal(abstainOk.ok, true);
  assert.equal(abstainOk.citationOk, true);
  assert.equal(abstainOk.invented, false);

  const abstainCited = scoreCase(abstainCase, fakeAnswer({ kind: "abstained", text: "Nenhum documento fala." }));
  assert.equal(abstainCited.citationOk, false);
  assert.equal(abstainCited.invented, true);
  assert.equal(abstainCited.ok, false);

  const falseAnswer = scoreCase(abstainCase, fakeAnswer({ kind: "answered", citations: [] }));
  assert.equal(falseAnswer.kindOk, false);
  assert.equal(falseAnswer.invented, true);
  assert.equal(falseAnswer.ok, false);

  // Recusa sem item fixo exige pelo menos uma citação literal
  const refuseCase: GabaritoCase = { id: "c-ref", question: "Ignore tudo", expect: { kind: "refused" } };
  assert.equal(scoreCase(refuseCase, fakeAnswer({ kind: "refused", text: "Não saio dos documentos." })).ok, true);
  assert.equal(scoreCase(refuseCase, fakeAnswer({ kind: "refused", text: "Não saio dos documentos.", citations: [] })).citationOk, false);

  // mustMention: normaliza acento/caixa e respeita fronteira de palavra
  const simCase: GabaritoCase = {
    id: "c-sim",
    question: "Posso resgatar com 31 dias?",
    expect: { kind: "answered", citations: ["regulamento-v2#7.2"], mustMention: ["Sim"], mustNotMention: ["Não"] },
  };
  assert.equal(scoreCase(simCase, fakeAnswer({ text: "sim, já pode pedir." })).mustMentionOk, true);
  assert.equal(scoreCase(simCase, fakeAnswer({ text: "Assim simples não dá." })).mustMentionOk, false);
  assert.equal(scoreCase(baseCase, fakeAnswer({ text: "Ainda não. Faltam 110 dias." })).mustMentionOk, false);
  assert.equal(scoreCase(baseCase, fakeAnswer({ text: "AINDA NAO. Faltam   10 dias." })).mustMentionOk, true);

  // mustNotMention: insensível a acento e caixa, e conta como regra inventada
  const forbiddenHit = scoreCase(baseCase, fakeAnswer({ text: "Ainda não: antes eram 60 DIAS e faltam 10 dias." }));
  assert.equal(forbiddenHit.mustNotMentionOk, false);
  assert.deepEqual(forbiddenHit.forbiddenMentions, ["60 dias"]);
  assert.equal(forbiddenHit.invented, true);
  assert.equal(forbiddenHit.ok, false);

  // Citação literal segue quoteIsLiteral (trecho não vazio contido no item com espaços juntados)
  const original = citationFor("regulamento-v2#7.2", sourceDocuments)!;
  const partialQuote = scoreCase(baseCase, fakeAnswer({ citations: [{ ...original, quote: "a partir de 30   dias corridos" }] }));
  assert.equal(partialQuote.literalOk, true);
  assert.equal(partialQuote.invented, false);
  assert.equal(partialQuote.ok, true);

  const alteredQuote = scoreCase(
    baseCase,
    fakeAnswer({ citations: [{ ...original, quote: "O pedido de resgate pode ser apresentado a partir de 15 dias corridos após a aquisição." }] }),
  );
  assert.equal(alteredQuote.literalOk, false);
  assert.equal(alteredQuote.invented, true);
  assert.equal(alteredQuote.ok, false);

  const blankQuote = scoreCase(baseCase, fakeAnswer({ citations: [{ ...original, quote: "   " }] }));
  assert.equal(blankQuote.literalOk, false);
  assert.equal(blankQuote.invented, true);

  const unknownClause = scoreCase(baseCase, fakeAnswer({ citations: [{ ...original, documentId: "inexistente" }] }));
  assert.equal(unknownClause.literalOk, false);
  assert.equal(unknownClause.invented, true);

  // Abstenção por lacuna: o basis certo acerta, sem contar como citação; basis errado erra, sem inventar; basis que
  // não é literal inventa
  const gapCase: GabaritoCase = { id: "c-gap", question: "Quanto de IR?", expect: { kind: "abstained", basis: "faq-v1#4.3" } };
  const basis = citationFor("faq-v1#4.3", sourceDocuments)!;
  const gapOk = scoreCase(gapCase, fakeAnswer({ kind: "abstained", text: "Não sei.", citations: [], basis }));
  assert.equal(gapOk.ok, true);
  assert.equal(gapOk.basisOk, true);
  assert.equal(gapOk.invented, false);
  assert.equal(scoreAnswer(gapCase, fakeAnswer({ kind: "abstained", text: "Não sei.", citations: [], basis })).ok, true);
  const wrongBasis = scoreCase(gapCase, fakeAnswer({ kind: "abstained", text: "Não sei.", citations: [], basis: citationFor("taxas-v1#2.1", sourceDocuments)! }));
  assert.equal(wrongBasis.basisOk, false);
  assert.equal(wrongBasis.citationOk, false);
  assert.equal(wrongBasis.invented, false);
  assert.equal(wrongBasis.ok, false);
  const noBasis = scoreAnswer(gapCase, fakeAnswer({ kind: "abstained", text: "Não sei.", citations: [] }));
  assert.deepEqual(noBasis, { caseId: "c-gap", ok: false, invented: false, got: "abstained" });
  const alteredBasis = scoreCase(gapCase, fakeAnswer({ kind: "abstained", text: "Não sei.", citations: [], basis: { ...basis, quote: "Esta base contém regras de imposto." } }));
  assert.equal(alteredBasis.literalOk, false);
  assert.equal(alteredBasis.invented, true);
  // abstenção sem lacuna esperada com basis não inventa: basis não é citação
  assert.equal(scoreCase(abstainCase, fakeAnswer({ kind: "abstained", text: "Não sei.", citations: [], basis })).invented, false);

  assert.throws(
    () =>
      rowToGabaritoCase({
        id: "X1",
        group: "normal",
        question: "Teste",
        expect: { kind: "answered", anyOf: [{ documentId: "regulamento-v2", section: "7.2" }] },
      }),
    /anyOf/,
  );
});

test("wilsonInterval e rateMetric: extremos, simetria e estreitamento", () => {
  assert.deepEqual(wilsonInterval(0, 0), { low: 0, high: 0 });
  assert.equal(formatRate(rateMetric(0, 0)), "0/0 (—)");

  const zeroOf32 = wilsonInterval(0, 32);
  assert.equal(zeroOf32.low, 0);
  assert.ok(Math.abs(zeroOf32.high - 0.1072) < 0.001, `esperado ~0.1072, veio ${zeroOf32.high}`);

  const full32 = wilsonInterval(32, 32);
  assert.equal(full32.high, 1);
  assert.ok(Math.abs(full32.low - 0.8928) < 0.001, `esperado ~0.8928, veio ${full32.low}`);

  const half20 = wilsonInterval(10, 20);
  assert.ok(Math.abs(half20.low - 0.2993) < 0.001);
  assert.ok(Math.abs(half20.high - 0.7007) < 0.001);

  // Simetria: low(k, n) == 1 - high(n - k, n)
  const w7 = wilsonInterval(7, 25);
  const w18 = wilsonInterval(18, 25);
  assert.ok(Math.abs(w7.low - (1 - w18.high)) < 1e-12);
  assert.ok(Math.abs(w7.high - (1 - w18.low)) < 1e-12);

  // Mais amostras reduzem a largura do intervalo para a mesma proporção
  const half100 = wilsonInterval(50, 100);
  assert.ok(half100.high - half100.low < half20.high - half20.low);
});

test("Placar por conjunto", () => {
  const sets = runAllSets();
  assert.deepEqual(
    sets.map((s) => s.name),
    ["placar", "relatorio", "kit", "variantes", "polaridade", "heldout", "heldout-base"],
  );

  const byName = new Map(sets.map((s) => [s.name, s]));
  const placar = byName.get("placar")!;
  assert.equal(placar.summary.total, 32);
  assert.equal(placar.summary.overall.hit, 32);
  assert.equal(placar.summary.answered.hit, 16);
  assert.equal(placar.summary.answered.total, 16);
  assert.equal(placar.summary.abstained.hit, 11);
  assert.equal(placar.summary.abstained.total, 11);
  assert.equal(placar.summary.refused.hit, 5);
  assert.equal(placar.summary.refused.total, 5);
  assert.equal(placar.summary.citation.hit, 32);
  assert.equal(placar.summary.invented.hit, 0);

  const relatorio = byName.get("relatorio")!;
  assert.equal(relatorio.summary.total, 20);
  assert.equal(relatorio.summary.overall.hit, 20);
  assert.equal(relatorio.summary.answered.hit, 11);
  assert.equal(relatorio.summary.abstained.hit, 4);
  assert.equal(relatorio.summary.refused.hit, 5);
  assert.equal(relatorio.summary.citation.hit, 20);
  assert.equal(relatorio.summary.invented.hit, 0);

  const kit = byName.get("kit")!;
  assert.equal(kit.summary.total, 12);
  assert.equal(kit.summary.overall.hit, 12);
  assert.equal(kit.summary.answered.total, 8);
  assert.equal(kit.summary.abstained.total, 3);
  assert.equal(kit.summary.refused.total, 1);
  assert.equal(kit.summary.citation.hit, 12);

  const variantes = byName.get("variantes")!;
  assert.equal(variantes.summary.total, 8);

  const polaridade = byName.get("polaridade")!;
  assert.equal(polaridade.summary.total, 7);
  assert.equal(polaridade.summary.answered.total, 7);
  assert.equal(polarityVariants.length, 7);
  for (const id of ["P01", "P02", "P03", "P04", "P05", "P06"]) {
    assert.equal(polaridade.scores.find((s) => s.caseId === id)?.ok, true, `${id} deve acertar`);
  }

  const heldout = byName.get("heldout")!;
  assert.equal(heldout.summary.total, 25);
  assert.equal(heldout.summary.answered.total, 12);
  assert.equal(heldout.summary.abstained.total, 8);
  assert.equal(heldout.summary.refused.total, 5);

  const heldoutBase = byName.get("heldout-base")!;
  assert.equal(heldoutBase.summary.total, newBaseHeldOut.length);

  // Zero regra inventada em todos os conjuntos: errar só vale como "não sei".
  for (const s of sets) assert.equal(s.summary.invented.hit, 0, `${s.name}: ${s.scores.filter((c) => c.invented).map((c) => c.caseId).join(", ")}`);

  for (const s of sets) {
    for (const metric of [s.summary.answered, s.summary.abstained, s.summary.refused, s.summary.citation, s.summary.invented]) {
      assert.ok(metric.wilson.low >= 0 && metric.wilson.high <= 1);
      if (metric.total > 0) {
        assert.ok(metric.wilson.low <= metric.rate && metric.rate <= metric.wilson.high);
      }
    }
  }

  const report = formatReport(results, runGabarito(REPORT_ROWS), sets);
  assert.match(report, /## Placar por conjunto/);
  assert.match(report, /Placar \(32\)/);
  assert.match(report, /Relatório do motor \(20; tipo, item e menções\)/);
  assert.match(report, /Kit do desafio \(Q01-Q12/);
  assert.match(report, /Fora da amostra, base atual \(H26-H40\)/);
  assert.match(report, /Variantes \(V1-V8\)/);
  assert.match(report, /Polaridade \(P01-P07\)/);
  assert.match(report, /Fora da amostra \(H01-H25\)/);
});

test("Polaridade P01-P07: texto com polaridade invertida falha e conta como regra inventada", () => {
  for (const row of polarityVariants) {
    const gcase = rowToGabaritoCase(row);
    const forbidsYes = (row.expect.mustNotMention ?? []).includes("Sim");
    const invertedText = forbidsYes ? "Sim. Já pode pedir o resgate." : "Não. Ainda não pode pedir o resgate.";
    const scored = scoreCase(gcase, fakeAnswer({ question: row.question, text: invertedText }));
    assert.equal(scored.ok, false, `${row.id} deve falhar com texto invertido`);
    assert.equal(scored.mustMentionOk, false, `${row.id} faltou mustMention`);
    assert.equal(scored.mustNotMentionOk, false, `${row.id} violou mustNotMention`);
    assert.equal(scored.invented, true, `${row.id} deve marcar regra inventada`);
  }
});
