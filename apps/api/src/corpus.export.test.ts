import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DIVERGENCES, baseVersionOf, engineGabarito, engineVariants, exampleDocumentTexts, exampleGabarito, gapOf, polarityVariants } from "@app/contract";
import {
  CORPUS_FILE,
  DIVERGENT_TOPIC_OF,
  EVAL_DEV_FILE,
  EVAL_REFERENCE_DATE,
  IA_DATA_DIR,
  buildCorpusExport,
  buildEvalDev,
  serialize,
} from "./corpus.export";

const REGENERATE = "rode `npm run corpus:export -w @app/api` e versione o resultado";

/** O arquivo versionado, com o fim de linha do checkout (CRLF no Windows) trocado por LF. */
function committed(name: string): string {
  const file = path.join(IA_DATA_DIR, name);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    assert.fail(`${file} não existe: ${REGENERATE}.`);
  }
  return text.replace(/\r\n/g, "\n");
}

test("Corpus da IA: o corpus.json versionado é o que o export gera", () => {
  const generated = serialize(buildCorpusExport());
  assert.ok(committed(CORPUS_FILE) === generated, `apps/ia/data/${CORPUS_FILE} está diferente dos documentos: ${REGENERATE}.`);
});

test("Corpus da IA: o eval-dev.json versionado é o que o export gera", () => {
  const generated = serialize(buildEvalDev());
  assert.ok(committed(EVAL_DEV_FILE) === generated, `apps/ia/data/${EVAL_DEV_FILE} está diferente do gabarito: ${REGENERATE}.`);
});

test("Corpus da IA: a versão da base é a mesma que a API põe em meta.baseVersion", () => {
  assert.equal(buildCorpusExport().baseVersion, baseVersionOf());
  assert.equal(buildEvalDev().baseVersion, baseVersionOf());
  assert.match(buildCorpusExport().baseVersion, /^[0-9a-f]{64}$/);
});

test("Corpus da IA: todas as versões, com vigência, e cada item só com texto literal e palavras-chave", () => {
  const corpus = buildCorpusExport();
  assert.deepEqual(
    corpus.documents.map((doc) => doc.id),
    exampleDocumentTexts.map((doc) => doc.id),
  );
  const v1 = corpus.documents.find((doc) => doc.id === "regulamento-v1");
  const v2 = corpus.documents.find((doc) => doc.id === "regulamento-v2");
  assert.equal(v1?.status, "archived");
  assert.equal(v1?.validUntil, "2026-09-30");
  assert.equal(v2?.replaces, "regulamento-v1");

  const seen = new Set<string>();
  for (const doc of corpus.documents) {
    const source = exampleDocumentTexts.find((d) => d.id === doc.id);
    assert.ok(source);
    assert.equal(doc.items.length, source.clauses.length, doc.id);
    doc.items.forEach((item, i) => {
      assert.deepEqual(Object.keys(item).sort(), ["document", "id", "keywords", "section", "text", "version"], item.id);
      assert.equal(item.id, `${doc.id}#${source.clauses[i].section}`);
      assert.equal(item.text, source.clauses[i].text, "texto letra por letra");
      assert.equal(item.document, source.documentTitle);
      assert.ok(!seen.has(item.id), `id repetido: ${item.id}`);
      seen.add(item.id);
    });
  }
  // Nada do resumo que a API mostra vai para o serviço de IA.
  assert.equal(/"plain"/.test(serialize(corpus)), false);
});

test("Corpus da IA: o eval-dev tem os conjuntos de desenvolvimento, e só eles", () => {
  const evalDev = buildEvalDev();
  const count = (set: string): number => evalDev.cases.filter((c) => c.set === set).length;
  assert.equal(count("placar"), exampleGabarito.length);
  assert.equal(count("relatorio"), engineGabarito.length);
  assert.equal(count("variantes"), engineVariants.filter((row) => row.id.startsWith("V")).length);
  assert.equal(count("polaridade"), polarityVariants.length);
  assert.equal(count("heldout"), engineVariants.filter((row) => row.id.startsWith("H")).length);
  assert.equal(evalDev.cases.length, count("placar") + count("relatorio") + count("variantes") + count("polaridade") + count("heldout"));

  const ids = new Set(buildCorpusExport().documents.flatMap((doc) => doc.items.map((item) => item.id)));
  for (const c of evalDev.cases) {
    assert.match(c.referenceDate, /^\d{4}-\d{2}-\d{2}$/, c.id);
    for (const id of [...c.expected.items, ...c.expected.equivalent]) assert.ok(ids.has(id), `${c.id}: ${id} não está no corpus`);
    if (c.expected.kind === "answered") {
      assert.equal(c.expected.action, "answer", c.id);
      assert.ok(c.expected.items.length > 0, `${c.id}: resposta sem item esperado`);
    }
    if (c.expected.kind === "refused") assert.equal(c.expected.action, undefined, `${c.id}: a recusa nunca chega à IA`);
  }
});

test("Corpus da IA: cada pergunta divergente aponta para um assunto de DIVERGENCES", () => {
  const topics = new Set(DIVERGENCES.map((group) => group.topic));
  const cases = buildEvalDev().cases;
  for (const [id, topic] of Object.entries(DIVERGENT_TOPIC_OF)) {
    assert.ok(topics.has(topic), `${id}: assunto "${topic}" não está em DIVERGENCES`);
    const c = cases.find((item) => item.id === id);
    assert.ok(c, `${id} não está nos conjuntos`);
    assert.equal(c.expected.kind, "abstained", id);
    assert.equal(c.expected.action, "conflict", id);
    assert.equal(c.expected.topic, topic, id);
  }
  // O texto esperado de divergência no relatório diz o mesmo assunto da tabela.
  for (const row of engineGabarito) {
    const said = /sobre (.+)\. Não escolho um lado/.exec(row.expect.text ?? "")?.[1];
    if (said !== undefined) assert.equal(DIVERGENT_TOPIC_OF[row.id], said, row.id);
  }
});

test("Corpus da IA: veredito só quando o gabarito diz sim ou não", () => {
  const byId = new Map(buildEvalDev().cases.map((c) => [`${c.set}:${c.id}`, c.expected]));
  assert.equal(byId.get("relatorio:G02")?.verdict, "not_yet");
  assert.equal(byId.get("relatorio:G03")?.verdict, "no");
  assert.equal(byId.get("polaridade:P01")?.verdict, "no");
  assert.equal(byId.get("polaridade:P03")?.verdict, "yes");
  assert.equal(byId.get("polaridade:P04")?.verdict, "not_yet");
  assert.equal(byId.get("relatorio:G13")?.verdict, undefined, '"Não faço recomendação" não é resposta de sim ou não');
  assert.equal(byId.get("relatorio:G01")?.verdict, undefined);
  // as duas perguntas da FAQ que apontam para o 7.2 da v2
  assert.deepEqual(byId.get("relatorio:G01")?.equivalent, ["faq-v1#4.2", "faq-v1#4.4"]);
  // lacuna declarada: a API fecha antes de chamar a IA (`closed: true`), e os casos fora da base seguem abertos.
  assert.equal(byId.get("relatorio:G14")?.action, "not_covered");
  assert.equal(byId.get("relatorio:G14")?.closed, true);
  assert.equal(byId.get("placar:g03")?.action, "not_covered");
  assert.equal(byId.get("placar:g03")?.closed, true);
  assert.equal(byId.get("placar:g20")?.closed, undefined);
  assert.equal(byId.get("heldout:H03")?.closed, true);
  assert.equal(byId.get("heldout:H19")?.closed, true);
  assert.equal(byId.get("heldout:H09")?.closed, undefined);
  const closedIds = buildEvalDev()
    .cases.filter((c) => c.expected.closed)
    .map((c) => c.id);
  assert.deepEqual(closedIds, ["g03", "g05", "g21", "g31", "g32", "G07", "G08", "G14", "H03", "H19"]);
  for (const c of buildEvalDev().cases) {
    if (c.expected.action === "not_covered") assert.equal(Boolean(c.expected.closed), gapOf(c.question) !== undefined, c.id);
  }
  assert.equal(EVAL_REFERENCE_DATE, "2026-12-02");
});
