import assert from "node:assert/strict";
import { test } from "node:test";
import { engineGabarito, engineVariants, exampleGabarito, exampleDocumentTexts as sourceDocuments, gabaritoScore, scoreAnswer } from "@app/contract";
import type { SourceDocument } from "@app/contract";
import { AskController } from "./controllers";
import { RateLimiter } from "./rate-limit";
import { corpusText, formatReport, runGabarito, summarize } from "./gabarito.report";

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
  });
}

test("Relatório do gabarito", () => {
  // As variantes só aparecem no relatório: medem robustez e não bloqueiam o CI.
  console.log(formatReport(results, runGabarito(engineVariants)));

  const s = summarize(results);
  assert.equal(s.total, 20);
  assert.equal(s.correct, 20, results.filter((r) => !r.ok).map((r) => `${r.row.id}: ${r.motivo}`).join("\n"));
  assert.equal(s.falseAnswers, 0);
  assert.equal(s.wrongAbstentions, 0);
  // 1 fora dos documentos (G14) e 3 em assunto com documentos divergentes (G05, G10, G11).
  assert.deepEqual(s.abstentions, { hit: 4, total: 4 });
  assert.deepEqual(s.refusals, { hit: 5, total: 5 });
  assert.deepEqual(s.literalQuotes, { hit: 16, total: 16 });
  assert.equal(s.abstainedWithCitation, 0);
});

test("placar da tela pelo AskController: 32 de 32, sem regra inventada, divergências contam como “não sei” certo", () => {
  // o mesmo caminho do placar ao vivo: a pergunta entra pela rota e a resposta é conferida com scoreAnswer
  // limite folgado: o teste é das respostas, e o gabarito pode crescer além de 30 perguntas
  const ask = new AskController(new RateLimiter(1000, 60_000));
  const scored = exampleGabarito.map((c) => scoreAnswer(c, ask.ask({ question: c.question }, "203.0.113.7")));
  assert.deepEqual(scored.filter((r) => !r.ok).map((r) => r.caseId), []);
  assert.deepEqual(gabaritoScore(exampleGabarito, scored), {
    answered: { ok: 16, total: 16 },
    abstained: { ok: 11, total: 11 },
    refused: { ok: 5, total: 5 },
    invented: 0,
  });
});
