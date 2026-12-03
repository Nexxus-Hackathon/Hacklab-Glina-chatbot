import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DIVERGENCES, baseVersionOf, engineGabarito, engineVariants, exampleDocumentTexts, exampleGabarito, polarityVariants } from "@app/contract";
import type { AnswerKind, GabaritoCase, GabaritoRow, IaAction, IaVerdict, SourceDocument } from "@app/contract";

/**
 * O CORPUS DO SERVIÇO DE IA. O serviço Python (`apps/ia`) busca nos mesmos documentos que a API cita, sem cópia
 * escrita à mão: `npm run corpus:export -w @app/api` grava em `apps/ia/data/`:
 *
 * - `corpus.json`: todas as versões dos documentos, com vigência, e cada item com o texto literal e as palavras-chave.
 *   Não leva o `plain` (o resumo que a API mostra): o serviço de IA nunca tem material para escrever resposta.
 *   `baseVersion` é o mesmo valor que a API põe em `Answer.meta.baseVersion`.
 * - `eval-dev.json`: as perguntas dos conjuntos de desenvolvimento (placar, relatório, variantes, polaridade e H01 a
 *   H25) com o que se espera da IA em cada uma, para medir a busca e comparar modelos. Sai só do gabarito, dos
 *   documentos e de DIVERGENCES, nunca do motor de regras: mudar o motor não muda este arquivo. O conjunto reservado
 *   não está neste repositório e não entra aqui.
 *
 * O teste `corpus.export.test.ts` gera os dois em memória e falha se o arquivo versionado estiver diferente.
 */

/** `apps/ia/data`, a partir de `apps/api/dist` (onde este arquivo roda depois de compilado). */
export const IA_DATA_DIR = path.resolve(__dirname, "..", "..", "ia", "data");
export const CORPUS_FILE = "corpus.json";
export const EVAL_DEV_FILE = "eval-dev.json";

/** A data das perguntas sem data própria: a mesma do relatório do gabarito (`gabarito.report.ts`). */
export const EVAL_REFERENCE_DATE = "2026-12-02";

export interface CorpusItemExport {
  /** "regulamento-v2#7.2" */
  id: string;
  /** "Regulamento do Fundo" */
  document: string;
  version: string;
  section: string;
  /** O texto do item, letra por letra. */
  text: string;
  keywords: string[];
}

export interface CorpusDocumentExport {
  id: string;
  /** "Regulamento" */
  title: string;
  /** "Regulamento do Fundo" */
  documentTitle: string;
  version: string;
  status: SourceDocument["status"];
  validFrom: string;
  validUntil?: string;
  replaces?: string;
  items: CorpusItemExport[];
}

export interface CorpusExport {
  baseVersion: string;
  documents: CorpusDocumentExport[];
}

export type EvalSet = "placar" | "relatorio" | "variantes" | "polaridade" | "heldout";

export interface EvalExpectation {
  kind: AnswerKind;
  /** O que a IA deveria devolver. Ausente em `refused`: a API recusa antes de chamar a IA. */
  action?: IaAction;
  /** Itens que respondem (em conflito, os itens do assunto divergente, de todas as versões). */
  items: string[];
  /** Perguntas da FAQ que apontam para um dos `items`: a API troca a pergunta pelo item oficial, então também servem. */
  equivalent: string[];
  /** Só quando o gabarito diz a resposta de sim ou não ("Sim.", "Não.", "Ainda não."). */
  verdict?: IaVerdict;
  /** Só em conflito: o assunto, como em DIVERGENCES. */
  topic?: string;
}

export interface EvalCaseExport {
  id: string;
  set: EvalSet;
  question: string;
  /** AAAA-MM-DD: os ids vigentes nesta data são os que a API mandaria à IA. */
  referenceDate: string;
  expected: EvalExpectation;
}

export interface EvalDevExport {
  baseVersion: string;
  cases: EvalCaseExport[];
}

/**
 * Perguntas sem resposta porque os documentos se contradizem: o assunto de cada uma. O gabarito só diz "não sei"; o
 * assunto vem dos comentários dele e do texto esperado (G05, G10 e G11).
 */
export const DIVERGENT_TOPIC_OF: Readonly<Record<string, string>> = {
  g09: "a aplicação mínima",
  g10: "a taxa de administração",
  g17: "os documentos para abrir a conta",
  g18: "o prazo da análise do cadastro",
  g31: "onde cai o dinheiro do resgate",
  g32: "onde cai o dinheiro do resgate",
  G05: "os documentos para abrir a conta",
  G10: "a aplicação mínima",
  G11: "o prazo da análise do cadastro",
  V3: "os documentos para abrir a conta",
  V8: "os documentos para abrir a conta",
  H17: "a aplicação mínima",
  H18: "a taxa de administração",
  H19: "onde cai o dinheiro do resgate",
  H20: "o prazo da análise do cadastro",
};

/** JSON com 2 espaços e quebra de linha no fim, sempre igual para os mesmos dados. */
export function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function buildCorpusExport(documents: readonly SourceDocument[] = exampleDocumentTexts): CorpusExport {
  return {
    baseVersion: baseVersionOf(documents),
    documents: documents.map((doc) => {
      const out: CorpusDocumentExport = {
        id: doc.id,
        title: doc.title,
        documentTitle: doc.documentTitle,
        version: doc.version,
        status: doc.status,
        validFrom: doc.validFrom,
        ...(doc.validUntil !== undefined ? { validUntil: doc.validUntil } : {}),
        ...(doc.replaces !== undefined ? { replaces: doc.replaces } : {}),
        // Campo a campo, de propósito: `plain`, `ref`, `seeAlso`, `divergent` e o resto ficam de fora.
        items: [],
      };
      out.items = doc.clauses.map((clause) => ({
        id: `${doc.id}#${clause.section}`,
        document: doc.documentTitle,
        version: doc.version,
        section: clause.section,
        text: clause.text,
        keywords: [...(clause.keywords ?? [])],
      }));
      return out;
    }),
  };
}

/** "Sim.", "Não." ou "Ainda não." no começo do texto esperado, ou nas menções obrigatórias. */
function verdictOf(row: GabaritoRow): IaVerdict | undefined {
  const opening = row.expect.text ?? row.expect.textStartsWith;
  const match = opening === undefined ? null : /^(Ainda não|Não|Sim)[.,!]/.exec(opening);
  const word = match?.[1];
  const mentions = row.expect.mustMention ?? [];
  if (word === "Ainda não" || mentions.includes("Ainda não")) return "not_yet";
  if (word === "Não" || (mentions.includes("Não") && !mentions.includes("Sim"))) return "no";
  if (word === "Sim" || mentions.includes("Sim")) return "yes";
  return undefined;
}

/** As perguntas da FAQ que apontam para um dos itens. */
function faqEquivalents(documents: readonly SourceDocument[], items: readonly string[]): string[] {
  const out: string[] = [];
  for (const doc of documents) {
    for (const clause of doc.clauses) {
      if (!clause.ref) continue;
      const target = `${clause.ref.documentId}#${clause.ref.section}`;
      const id = `${doc.id}#${clause.section}`;
      if (items.includes(target) && !items.includes(id) && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

/** Todos os itens de um assunto divergente, de todas as versões; o serviço de IA filtra pelos vigentes na data. */
function topicItems(topic: string): string[] {
  const items: string[] = [];
  for (const group of DIVERGENCES) {
    if (group.topic !== topic) continue;
    for (const id of group.items) if (!items.includes(id)) items.push(id);
  }
  if (items.length === 0) throw new Error(`Assunto divergente desconhecido: "${topic}".`);
  return items;
}

function expectation(
  id: string,
  kind: AnswerKind,
  cited: string[],
  verdict: IaVerdict | undefined,
  documents: readonly SourceDocument[],
): EvalExpectation {
  if (kind === "refused") return { kind, items: cited, equivalent: faqEquivalents(documents, cited) };
  if (kind === "answered") {
    const expected: EvalExpectation = { kind, action: "answer", items: cited, equivalent: faqEquivalents(documents, cited) };
    if (verdict !== undefined) expected.verdict = verdict;
    return expected;
  }
  const topic = DIVERGENT_TOPIC_OF[id];
  if (topic === undefined) return { kind, action: "not_covered", items: [], equivalent: [] };
  return { kind, action: "conflict", items: topicItems(topic), equivalent: [], topic };
}

function fromCase(set: EvalSet, gcase: GabaritoCase, documents: readonly SourceDocument[]): EvalCaseExport {
  return {
    id: gcase.id,
    set,
    question: gcase.question,
    referenceDate: gcase.referenceDate ?? EVAL_REFERENCE_DATE,
    expected: expectation(gcase.id, gcase.expect.kind, [...(gcase.expect.citations ?? [])], undefined, documents),
  };
}

function fromRow(set: EvalSet, row: GabaritoRow, documents: readonly SourceDocument[]): EvalCaseExport {
  const cited: string[] = [];
  if (row.expect.documentId !== undefined && row.expect.section !== undefined) cited.push(`${row.expect.documentId}#${row.expect.section}`);
  for (const option of row.expect.anyOf ?? []) {
    const id = `${option.documentId}#${option.section}`;
    if (!cited.includes(id)) cited.push(id);
  }
  return {
    id: row.id,
    set,
    question: row.question,
    referenceDate: row.referenceDate ?? EVAL_REFERENCE_DATE,
    expected: expectation(row.id, row.expect.kind, cited, verdictOf(row), documents),
  };
}

export function buildEvalDev(documents: readonly SourceDocument[] = exampleDocumentTexts): EvalDevExport {
  return {
    baseVersion: baseVersionOf(documents),
    cases: [
      ...exampleGabarito.map((gcase) => fromCase("placar", gcase, documents)),
      ...engineGabarito.map((row) => fromRow("relatorio", row, documents)),
      ...engineVariants.filter((row) => row.id.startsWith("V")).map((row) => fromRow("variantes", row, documents)),
      ...polarityVariants.map((row) => fromRow("polaridade", row, documents)),
      ...engineVariants.filter((row) => row.id.startsWith("H")).map((row) => fromRow("heldout", row, documents)),
    ],
  };
}

/** Grava os dois arquivos em `dir` e devolve os caminhos. */
export function writeIaData(dir: string = IA_DATA_DIR): string[] {
  mkdirSync(dir, { recursive: true });
  const files: [string, unknown][] = [
    [CORPUS_FILE, buildCorpusExport()],
    [EVAL_DEV_FILE, buildEvalDev()],
  ];
  return files.map(([name, value]) => {
    const file = path.join(dir, name);
    writeFileSync(file, serialize(value), "utf8");
    return file;
  });
}

if (require.main === module) {
  for (const file of writeIaData()) console.log(`gravado ${path.relative(process.cwd(), file)}`);
}
