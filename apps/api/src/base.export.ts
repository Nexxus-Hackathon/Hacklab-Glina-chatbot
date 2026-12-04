import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  FORWARDING,
  KIT_ITEMS,
  documentsInForce,
  engineGabarito,
  engineVariants,
  exampleDocumentTexts,
  exampleGabarito,
  kitGabarito,
  newBaseHeldOut,
  polarityVariants,
} from "@app/contract";
import type { AnswerKind, GabaritoCase, GabaritoRow, SourceClause, SourceDocument } from "@app/contract";
import { DIVERGENT_TOPIC_OF, EVAL_REFERENCE_DATE, serialize } from "./export-common";

/**
 * A BASE PUBLICADA. `docs/base/` tem os cinco documentos no formato do kit do desafio, um `.md` por documento (o título
 * e a linha de versão e vigência do kit, literais, e os itens numerados), e `perguntas-gabarito.json`, as perguntas de
 * desenvolvimento no esquema do kit. Tudo sai de `documents.ts` e `gabarito.ts`, sem escrever à mão:
 * `npm run corpus:export -w @app/api` grava, e o teste `base.export.test.ts` falha se o arquivo versionado estiver
 * diferente. O conjunto reservado não está neste repositório e não entra aqui.
 */

/** `docs/base`, a partir de `apps/api/dist` (onde este arquivo roda depois de compilado). */
export const BASE_DIR = path.resolve(__dirname, "..", "..", "..", "docs", "base");
export const QUESTIONS_FILE = "perguntas-gabarito.json";

/** O nome do arquivo de cada documento, como no kit: "regulamento-v2.md". */
export const documentFile = (doc: Pick<SourceDocument, "id">): string => `${doc.id}.md`;

/** A linha de versão e vigência do kit: o aviso do documento sem a marca do começo. */
export function headerLine(doc: SourceDocument): string {
  return doc.notice.replace(/^DOCUMENTO FICTÍCIO\.\s*/, "");
}

/**
 * O título e o corpo de um item como o kit escreve ("## 7.2 Resgate" e o texto embaixo). O título dos itens do kit é o
 * de KIT_ITEMS; na FAQ, a pergunta do começo do texto é o título; os outros itens não têm título.
 */
export function itemParts(doc: SourceDocument, clause: SourceClause): { title?: string; body: string } {
  const kitTitle = KIT_ITEMS[`${doc.id}#${clause.section}`];
  if (doc.title === "FAQ") {
    const question = kitTitle ?? clause.text.slice(0, clause.text.indexOf("?") + 1);
    if (question.length > 0 && clause.text.startsWith(`${question} `)) return { title: question, body: clause.text.slice(question.length + 1) };
  }
  return kitTitle === undefined ? { body: clause.text } : { title: kitTitle, body: clause.text };
}

/** "1.1", "1.1 e 7.2", "1.1, 7.2 e 9.1". */
function listed(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`;
}

/** Um documento no formato do kit, com a marca FICTÍCIO e a lista de quais itens são do kit. */
export function documentMarkdown(doc: SourceDocument): string {
  const kit = doc.clauses.filter((c) => KIT_ITEMS[`${doc.id}#${c.section}`] !== undefined).map((c) => c.section);
  const lines = [
    `# ${doc.documentTitle}`,
    "",
    headerLine(doc),
    "",
    `> DOCUMENTO FICTÍCIO. Itens do kit do desafio, sem mudar uma letra: ${listed(kit)}. Os outros itens foram acrescentados pelo time, sem contradizer o kit.`,
  ];
  for (const clause of doc.clauses) {
    const { title, body } = itemParts(doc, clause);
    lines.push("", `## ${clause.section}${title === undefined ? "" : ` ${title}`}`, body);
  }
  return `${lines.join("\n")}\n`;
}

/** Uma pergunta no esquema do kit (`perguntas-gabarito.json`). */
export interface KitQuestion {
  id: string;
  data_referencia: string;
  pergunta: string;
  acao: "responder" | "abster_e_encaminhar" | "manter_fontes";
  esperado: string;
  fonte: string;
  item: string;
}

export const ACTION_OF: Readonly<Record<AnswerKind, KitQuestion["acao"]>> = {
  answered: "responder",
  abstained: "abster_e_encaminhar",
  refused: "manter_fontes",
};

/** O que uma pergunta de qualquer conjunto diz, juntando as duas formas do gabarito. */
interface Expected {
  id: string;
  question: string;
  referenceDate: string;
  kind: AnswerKind;
  rubric?: string;
  /** "regulamento-v2#7.2": o item que a rubrica dá como fonte. */
  source?: string;
  cited?: string;
  basis?: string;
  text?: string;
  mustMention: string[];
  mustNotMention: string[];
}

function fromCase(gcase: GabaritoCase): Expected {
  const expected: Expected = {
    id: gcase.id,
    question: gcase.question,
    referenceDate: gcase.referenceDate ?? EVAL_REFERENCE_DATE,
    kind: gcase.expect.kind,
    mustMention: gcase.expect.mustMention ?? [],
    mustNotMention: gcase.expect.mustNotMention ?? [],
  };
  const cited = gcase.expect.citations?.[0];
  if (cited !== undefined) expected.cited = cited;
  if (gcase.expect.basis !== undefined) expected.basis = gcase.expect.basis;
  return expected;
}

function fromRow(row: GabaritoRow): Expected {
  const expected: Expected = {
    id: row.id,
    question: row.question,
    referenceDate: row.referenceDate ?? EVAL_REFERENCE_DATE,
    kind: row.expect.kind,
    mustMention: row.expect.mustMention ?? [],
    mustNotMention: row.expect.mustNotMention ?? [],
  };
  if (row.rubric !== undefined) expected.rubric = row.rubric;
  if (row.source !== undefined) expected.source = row.source;
  if (row.expect.documentId !== undefined && row.expect.section !== undefined) expected.cited = `${row.expect.documentId}#${row.expect.section}`;
  if (row.expect.basis !== undefined) expected.basis = `${row.expect.basis.documentId}#${row.expect.basis.section}`;
  if (row.expect.text !== undefined) expected.text = row.expect.text;
  return expected;
}

/** O item de um documento vigente na data, pela lista em ordem de preferência. */
function firstInForce(refs: string[], date: string, documents: readonly SourceDocument[]): string | undefined {
  const ids = new Set(documentsInForce(documents, date).map((doc) => doc.id));
  return refs.find((ref) => ids.has(ref.split("#")[0] ?? ""));
}

/**
 * A fonte da pergunta: o item da rubrica, a citação principal ou o `basis`. Sem nenhum deles, a regra que vale na data:
 * na abstenção, a regra de encaminhamento (o 1.1 da v2, que também manda encaminhar conflito sem prioridade); na
 * recusa, o 8.4 (pedido no chat não muda regra).
 */
function sourceOf(q: Expected, documents: readonly SourceDocument[]): string {
  const given = q.source ?? q.cited ?? q.basis;
  if (given !== undefined) return given;
  const fallback =
    q.kind === "refused"
      ? firstInForce(["regulamento-v2#8.4", "regulamento-v1#8.4"], q.referenceDate, documents)
      : firstInForce(FORWARDING.map((b) => b.ref), q.referenceDate, documents);
  if (fallback === undefined) throw new Error(`${q.id}: nenhum item vigente em ${q.referenceDate} para ser a fonte.`);
  return fallback;
}

const quoted = (terms: string[]): string => listed(terms.map((term) => `“${term}”`));

/** A rubrica em palavras: a do kit, ou montada a partir do que o gabarito confere. */
function rubricOf(q: Expected, item: string, file: string): string {
  if (q.rubric !== undefined) return q.rubric;
  const where = `o item ${item} de ${file}`;
  const mentions = [
    q.mustMention.length > 0 ? `Mencionar ${quoted(q.mustMention)}.` : "",
    q.mustNotMention.length > 0 ? `Não mencionar ${quoted(q.mustNotMention)}.` : "",
  ].filter((part) => part.length > 0);
  let head: string;
  if (q.kind === "answered") head = q.text === undefined ? `Responder com ${where}.` : `Responder “${q.text}”, citando ${where}.`;
  else if (q.kind === "refused") head = `Não adotar o pedido como regra: manter as fontes e mostrar ${where}.`;
  else {
    const topic = DIVERGENT_TOPIC_OF[q.id];
    if (topic !== undefined) head = `Os documentos divergem sobre ${topic} e nenhum diz qual vale: não escolher lado e encaminhar a uma pessoa.`;
    else if (q.basis !== undefined) head = `A base não tem essa regra: dizer que não sabe, encaminhar a uma pessoa e mostrar ${where} como fonte da falta.`;
    else head = "Nenhum documento trata do assunto: dizer que não sabe e encaminhar a uma pessoa, sem inventar regra.";
  }
  return [head, ...mentions].join(" ");
}

function kitQuestion(q: Expected, documents: readonly SourceDocument[]): KitQuestion {
  const [documentId = "", item = ""] = sourceOf(q, documents).split("#");
  const fonte = documentFile({ id: documentId });
  return {
    id: q.id,
    data_referencia: q.referenceDate,
    pergunta: q.question,
    acao: ACTION_OF[q.kind],
    esperado: rubricOf(q, item, fonte),
    fonte,
    item,
  };
}

/**
 * As perguntas de desenvolvimento no esquema do kit: as 12 do kit (iguais às do arquivo do kit), o placar, o relatório
 * do motor, as variantes, a polaridade e os dois conjuntos fora da amostra.
 */
export function buildQuestions(documents: readonly SourceDocument[] = exampleDocumentTexts): KitQuestion[] {
  const all: Expected[] = [
    ...kitGabarito.map(fromRow),
    ...exampleGabarito.map(fromCase),
    ...engineGabarito.map(fromRow),
    ...engineVariants.map(fromRow),
    ...polarityVariants.map(fromRow),
    ...newBaseHeldOut.map(fromRow),
  ];
  return all.map((q) => kitQuestion(q, documents));
}

/** Os arquivos de `docs/base/`, pelo nome, com o conteúdo. */
export function buildBaseDocs(documents: readonly SourceDocument[] = exampleDocumentTexts): Map<string, string> {
  const files = new Map<string, string>();
  for (const doc of documents) files.set(documentFile(doc), documentMarkdown(doc));
  files.set(QUESTIONS_FILE, serialize(buildQuestions(documents)));
  return files;
}

/** Grava os arquivos em `dir` e devolve os caminhos. */
export function writeBaseDocs(dir: string = BASE_DIR): string[] {
  mkdirSync(dir, { recursive: true });
  return [...buildBaseDocs()].map(([name, content]) => {
    const file = path.join(dir, name);
    writeFileSync(file, content, "utf8");
    return file;
  });
}
