import assert from "node:assert/strict";
import { test } from "node:test";
import { DIVERGENCES, exampleDocuments, exampleDocumentTexts as sourceDocuments } from "@app/contract";
import type { SourceClause, SourceDocument } from "@app/contract";

/** Os números de um texto pelo valor: "10,00" e "10" valem o mesmo, e "1" não casa dentro de "10". */
function numbers(text: string): number[] {
  return (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")));
}

/** Minúsculas e sem acento, para comparar palavras. */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function findDocument(id: string): SourceDocument {
  const doc = sourceDocuments.find((d) => d.id === id);
  assert.ok(doc, `documento ${id} não existe`);
  return doc;
}

function findClause(documentId: string, section: string): SourceClause {
  const clause = findDocument(documentId).clauses.find((c) => c.section === section);
  assert.ok(clause, `item ${documentId} ${section} não existe`);
  return clause;
}

function assertNumbersIn(source: string, target: string, label: string): void {
  const available = numbers(target);
  for (const n of numbers(source)) assert.ok(available.includes(n), `${label}: o número ${n} não está em "${target}"`);
}

test("Mesa: 5 documentos na ordem, v1 arquivada antes da v2", () => {
  const ids = ["regulamento-v1", "regulamento-v2", "faq-v1", "taxas-v1", "kyc-v1"];
  assert.deepEqual(
    sourceDocuments.map((d) => d.id),
    ids,
  );
  assert.deepEqual(
    exampleDocuments.map((d) => d.id),
    ids,
  );
  const v1 = findDocument("regulamento-v1");
  const v2 = findDocument("regulamento-v2");
  assert.equal(v1.status, "archived");
  assert.ok(v1.validUntil);
  assert.ok(v1.validUntil < v2.validFrom);
  assert.equal(findDocument("faq-v1").validFrom, "2026-01-02");
  for (const summary of exampleDocuments) assert.equal("clauses" in summary, false);
});

test("Todo documento tem a marca FICTÍCIO", () => {
  for (const doc of sourceDocuments) assert.match(doc.notice, /FICTÍCIO/, doc.id);
});

test("Itens numerados e únicos", () => {
  for (const doc of sourceDocuments) {
    assert.ok(doc.clauses.length > 0, doc.id);
    const seen = new Set<string>();
    for (const clause of doc.clauses) {
      assert.match(clause.section, /^\d+(\.\d+)?$/, `${doc.id} ${clause.section}`);
      assert.equal(seen.has(clause.section), false, `${doc.id} repete ${clause.section}`);
      seen.add(clause.section);
    }
  }
});

test("Sementes do catálogo", () => {
  assert.match(findClause("regulamento-v2", "7.2").text, /30 \(trinta\) dias/);
  assert.match(findClause("regulamento-v1", "7.2").text, /60 \(sessenta\) dias/);
  assert.match(findClause("taxas-v1", "2.1").text, /US\$ 10,00/);
  const kyc = findClause("kyc-v1", "1.3").text;
  for (const part of ["ficha cadastral", "comprovante de endereço", "declaração de origem dos recursos"]) assert.ok(kyc.includes(part), part);
});

test("Resposta simples não inventa número", () => {
  for (const doc of sourceDocuments) {
    for (const clause of doc.clauses) {
      const label = `${doc.id} ${clause.section}`;
      if (clause.ref) {
        const official = findClause(clause.ref.documentId, clause.ref.section);
        // O fim "Ver Regulamento v2, item 7.2." é a remissão ao item, não parte da resposta.
        const answer = clause.text.replace(/\s*Ver [^?]*$/, "");
        assertNumbersIn(answer, official.text, label);
        assertNumbersIn(clause.plain, official.text, label);
      } else {
        assertNumbersIn(clause.plain, clause.text, label);
      }
    }
  }
});

test("FAQ: as perguntas do capítulo 4 apontam para item vigente que existe", () => {
  const faq = findDocument("faq-v1");
  const pointing = faq.clauses.filter((c) => c.ref);
  assert.deepEqual(
    pointing.map((c) => c.section),
    faq.clauses.filter((c) => c.section.startsWith("4.")).map((c) => c.section),
  );
  assert.equal(pointing.length, 10);
  for (const clause of pointing) {
    assert.ok(clause.ref, `FAQ ${clause.section} sem ref`);
    // A remissão no texto ("Ver Regulamento v2, item 7.2.") bate com o ref.
    assert.ok(clause.text.includes(`item ${clause.ref.section}`) || clause.text.includes(`itens ${clause.ref.section}`), `FAQ ${clause.section}`);
    assert.equal(findDocument(clause.ref.documentId).status, "current", `FAQ ${clause.section}`);
    const official = findClause(clause.ref.documentId, clause.ref.section);
    assert.equal(clause.plain, official.plain, `FAQ ${clause.section}`);
  }
});

test("Mudança marcada bate com a versão antiga", () => {
  let changed = 0;
  for (const doc of sourceDocuments) {
    for (const clause of doc.clauses) {
      if (!clause.change) continue;
      changed++;
      const label = `${doc.id} ${clause.section}`;
      assert.ok(doc.replaces, `${label}: documento sem replaces`);
      const old = findClause(doc.replaces, clause.section);
      const [previous] = numbers(clause.change.previous);
      assert.ok(previous !== undefined, `${label}: rótulo sem número`);
      assert.ok(numbers(old.text).includes(previous), `${label}: ${previous} não está em "${old.text}"`);
      if (clause.change.previousDays !== undefined) assert.equal(clause.change.previousDays, previous, label);
    }
  }
  assert.ok(changed > 0);
});

test("Perguntas sem resposta continuam sem resposta", () => {
  const forbidden = ["imposto", "tribut", "cripto", "bitcoin", "corretagem", "seguro", "cartao", "ouvidoria"];
  for (const doc of sourceDocuments) {
    const texts = [doc.documentTitle, doc.notice, ...doc.clauses.flatMap((c) => [c.text, c.plain, ...(c.keywords ?? [])])];
    for (const text of texts) {
      const plain = normalize(text);
      for (const word of forbidden) assert.equal(plain.includes(word), false, `${doc.id}: "${word}" em "${text}"`);
    }
  }
});

test("Divergências: cada item listado existe e aponta para os outros itens do mesmo assunto", () => {
  assert.equal(DIVERGENCES.length, 6);
  for (const { topic, items } of DIVERGENCES) {
    assert.ok(items.length >= 2, topic);
    const texts = new Set<string>();
    for (const ref of items) {
      const [documentId = "", section = ""] = ref.split("#");
      const clause = findClause(documentId, section);
      assert.deepEqual(clause.divergent, { topic, with: items.filter((other) => other !== ref) }, ref);
      texts.add(clause.text);
    }
    // Dizem coisas diferentes: não é o mesmo texto repetido.
    assert.ok(texts.size >= 2, topic);
  }
  const marked = sourceDocuments.flatMap((d) => d.clauses.filter((c) => c.divergent).map((c) => `${d.id}#${c.section}`));
  assert.deepEqual(new Set(marked), new Set(DIVERGENCES.flatMap((d) => d.items)));
});

test("Divergências: a pergunta da FAQ que aponta para um lado é divergente também", () => {
  for (const doc of sourceDocuments) {
    for (const clause of doc.clauses) {
      if (!clause.ref) continue;
      const official = findClause(clause.ref.documentId, clause.ref.section);
      assert.equal(Boolean(clause.divergent), Boolean(official.divergent), `${doc.id} ${clause.section}`);
    }
  }
});

test("seeAlso aponta para item que existe e não é divergente", () => {
  for (const doc of sourceDocuments) {
    for (const clause of doc.clauses) {
      for (const ref of clause.seeAlso ?? []) {
        const [documentId = "", section = ""] = ref.split("#");
        const target = findClause(documentId, section);
        assert.equal(target.divergent, undefined, `${doc.id} ${clause.section} → ${ref}`);
        assert.notEqual(ref, `${doc.id}#${clause.section}`);
      }
    }
  }
});
