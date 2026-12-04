import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { KIT_ITEMS, exampleDocumentTexts, kitGabarito } from "@app/contract";
import { ACTION_OF, BASE_DIR, QUESTIONS_FILE, buildBaseDocs, buildQuestions, documentFile, headerLine, itemParts } from "./base.export";
import type { KitQuestion } from "./base.export";

const REGENERATE = "rode `npm run corpus:export -w @app/api` e versione o resultado";

/** A cópia dos arquivos do kit do desafio guardada no repositório, só para os testes (sem rede). */
const KIT_DIR = path.resolve(__dirname, "..", "..", "..", "packages", "contract", "src", "fixtures", "kit");

/** O arquivo, com o fim de linha do checkout (CRLF no Windows) trocado por LF. */
function read(dir: string, name: string): string {
  const file = path.join(dir, name);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    assert.fail(`${file} não existe.`);
  }
  return text.replace(/\r\n/g, "\n");
}

/** Um `.md` no formato do kit: o título (H1), a linha de versão e os itens ("## 7.2 Resgate" e o texto embaixo). */
interface ParsedMarkdown {
  title: string;
  header: string;
  items: Map<string, { title: string; text: string }>;
}

function parseMarkdown(text: string): ParsedMarkdown {
  const lines = text.split("\n");
  const title = (lines[0] ?? "").replace(/^# /, "");
  const header = lines[2] ?? "";
  const items = new Map<string, { title: string; text: string }>();
  for (const block of text.split(/\n(?=## )/).slice(1)) {
    const [heading = "", ...body] = block.split("\n");
    const match = /^## (\d+(?:\.\d+)?)(?: (.*))?$/.exec(heading);
    assert.ok(match, `cabeçalho de item torto: "${heading}"`);
    items.set(match[1] ?? "", { title: match[2] ?? "", text: body.join("\n").trim() });
  }
  return { title, header, items };
}

test("Base publicada: os arquivos de docs/base são os que o export gera de documents.ts e gabarito.ts", () => {
  for (const [name, generated] of buildBaseDocs()) {
    assert.ok(read(BASE_DIR, name) === generated, `docs/base/${name} está diferente dos documentos ou do gabarito: ${REGENERATE}.`);
  }
});

test("Base publicada: um .md por documento, com o título, a linha de versão, a marca FICTÍCIO e todos os itens, na ordem", () => {
  for (const doc of exampleDocumentTexts) {
    const parsed = parseMarkdown(read(BASE_DIR, documentFile(doc)));
    assert.equal(parsed.title, doc.documentTitle, doc.id);
    assert.match(parsed.title, /FICTÍCIO/, doc.id);
    assert.equal(parsed.header, headerLine(doc), doc.id);
    assert.deepEqual([...parsed.items.keys()], doc.clauses.map((c) => c.section), doc.id);
    for (const clause of doc.clauses) {
      const { title, body } = itemParts(doc, clause);
      const item = parsed.items.get(clause.section);
      assert.equal(item?.text, body, `${doc.id} ${clause.section}`);
      assert.equal(item?.title, title ?? "", `${doc.id} ${clause.section}`);
      // o corpo (na FAQ, a pergunta e o corpo) refaz o texto citado, letra por letra
      const rebuilt = doc.title === "FAQ" && title !== undefined ? `${title} ${body}` : body;
      assert.equal(rebuilt, clause.text, `${doc.id} ${clause.section}`);
    }
  }
});

test("Kit: os 12 itens do kit (número, título e texto) e os 5 cabeçalhos são iguais aos arquivos do kit", () => {
  let checked = 0;
  for (const doc of exampleDocumentTexts) {
    const kit = parseMarkdown(read(KIT_DIR, documentFile(doc)));
    const published = parseMarkdown(read(BASE_DIR, documentFile(doc)));
    // mesmo título e mesma linha de versão e vigência
    assert.equal(published.title, kit.title, doc.id);
    assert.equal(published.header, kit.header, doc.id);
    assert.equal(headerLine(doc), kit.header, doc.id);
    // cada item do kit está na base, igual
    for (const [section, item] of kit.items) {
      const ref = `${doc.id}#${section}`;
      assert.equal(KIT_ITEMS[ref], item.title, `${ref}: título`);
      assert.deepEqual(published.items.get(section), item, `${ref}: no .md publicado`);
      const clause = doc.clauses.find((c) => c.section === section);
      assert.ok(clause, `${ref} não está em documents.ts`);
      assert.equal(clause.text, doc.title === "FAQ" ? `${item.title} ${item.text}` : item.text, `${ref}: texto em documents.ts`);
      checked += 1;
    }
  }
  assert.equal(checked, 12);
  assert.equal(Object.keys(KIT_ITEMS).length, 12);
});

test("Kit: as 12 perguntas do gabarito do kit estão no conjunto do kit, com a mesma data, ação, rubrica e fonte", () => {
  const kit = JSON.parse(read(KIT_DIR, "perguntas-gabarito.json")) as KitQuestion[];
  assert.deepEqual(
    kitGabarito.map((row) => row.id),
    kit.map((q) => q.id),
  );
  for (const q of kit) {
    const row = kitGabarito.find((r) => r.id === q.id);
    assert.ok(row, q.id);
    assert.equal(row.question, q.pergunta, q.id);
    assert.equal(row.referenceDate, q.data_referencia, q.id);
    assert.equal(ACTION_OF[row.expect.kind], q.acao, q.id);
    assert.equal(row.rubric, q.esperado, q.id);
    const source = `${q.fonte.replace(/\.md$/, "")}#${q.item}`;
    // o item do kit é a citação principal, o basis da abstenção, ou um dos itens citados (Q05: o exemplo)
    const main = row.expect.documentId === undefined ? undefined : `${row.expect.documentId}#${row.expect.section}`;
    const basis = row.expect.basis === undefined ? undefined : `${row.expect.basis.documentId}#${row.expect.basis.section}`;
    if (row.expect.kind === "abstained") assert.equal(basis, source, q.id);
    else assert.ok(main === source || (row.source === source && row.expect.alsoCites?.includes(source)), `${q.id}: ${source}`);
  }
  // e saem iguais, objeto por objeto, no começo das perguntas publicadas
  assert.deepEqual(buildQuestions().slice(0, 12), kit);
});

test("Base publicada: as perguntas de desenvolvimento no esquema do kit, com ids únicos e fonte em documento vigente na data", () => {
  const questions = JSON.parse(read(BASE_DIR, QUESTIONS_FILE)) as KitQuestion[];
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length);
  const files = new Set(exampleDocumentTexts.map((doc) => documentFile(doc)));
  for (const q of questions) {
    assert.deepEqual(Object.keys(q), ["id", "data_referencia", "pergunta", "acao", "esperado", "fonte", "item"], q.id);
    assert.match(q.data_referencia, /^\d{4}-\d{2}-\d{2}$/, q.id);
    assert.ok(["responder", "abster_e_encaminhar", "manter_fontes"].includes(q.acao), q.id);
    assert.ok(files.has(q.fonte), `${q.id}: ${q.fonte}`);
    const doc = exampleDocumentTexts.find((d) => documentFile(d) === q.fonte);
    assert.ok(doc?.clauses.some((c) => c.section === q.item), `${q.id}: ${q.fonte} ${q.item}`);
    // a data escrita na pergunta ("Em 15/09/2026, ...") vale mais que a data de referência
    const written = /(\d{2})\/(\d{2})\/(\d{4})/.exec(q.pergunta);
    const date = written && !/apli|adquir|compr|invest|deposit/i.test(q.pergunta) ? `${written[3]}-${written[2]}-${written[1]}` : q.data_referencia;
    assert.ok(doc && doc.validFrom <= date && (doc.validUntil === undefined || date <= doc.validUntil), `${q.id}: ${q.fonte} não vale em ${date}`);
    assert.ok(q.esperado.length > 0, q.id);
  }
});
