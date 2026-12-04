import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  engineGabarito,
  engineVariants,
  exampleGabarito,
  formatRate,
  kitGabarito,
  newBaseHeldOut,
  polarityVariants,
  rateMetric,
  rowToGabaritoCase,
  scoreCase,
  summarizeSet,
} from "@app/contract";
import type { Answer, AnswerKind, AnswerMeta, AnswerOrigin, ApiError, CaseScore, GabaritoCase, RateMetric, SetSummary } from "@app/contract";

/**
 * AVALIAÇÃO POR HTTP. Envia os conjuntos de perguntas para uma API no ar (`POST /api/ask`),
 * respeitando o limite por minuto, medindo latência (p50/p95), `meta.origin` (com o motivo da
 * reserva, `meta.fallback`) e `meta.baseVersion`, e grava os resultados em JSON e Markdown fora do repositório por padrão. Aceita também um
 * conjunto externo no esquema do kit (`--file`), lido do disco e nunca copiado para o repositório.
 */

export type EvalSetName = "placar" | "relatorio" | "kit" | "variantes" | "polaridade" | "heldout" | "heldout-base" | "todos";

/** Os grupos somados no relatório: cada conjunto pertence a um. */
export type EvalGroupKind = "desenvolvimento" | "fora-da-amostra" | "kit" | "externo";

export interface EvalCaseGroup {
  name: string;
  label: string;
  /** Em que linha somada o conjunto entra. */
  kind: EvalGroupKind;
  cases: GabaritoCase[];
}

export interface EvalCliOptions {
  url: string;
  set: EvalSetName;
  /** `--set` veio na linha de comando (com `--file` e sem `--set`, só o conjunto externo roda). */
  setGiven: boolean;
  /** A configuração da API medida, em palavras de quem roda (`--label`). */
  label?: string;
  /** Conjunto externo no esquema do kit (`--file`). */
  file?: string;
  out: string;
  delayMs: number;
  maxRetries: number;
  timeoutMs: number;
  help: boolean;
}

export interface LatencyStats {
  count: number;
  p50Ms: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
}

export interface OriginCounts {
  rule: number;
  ai: number;
  "ai-fallback": number;
  unknown: number;
}

/** As respostas `ai-fallback` por motivo (`meta.fallback`); "sem-motivo" quando a API não diz. */
export type FallbackCounts = Record<string, number>;

export interface EvaluatedCaseResult {
  caseId: string;
  case: GabaritoCase;
  answer?: Answer;
  score?: CaseScore;
  error?: string;
  latencyMs: number;
  retries429: number;
}

export interface EvaluatedSetReport {
  name: string;
  label: string;
  attempted: number;
  scored: number;
  errors: number;
  summary: SetSummary;
  latency: LatencyStats;
  origins: OriginCounts;
  fallbacks: FallbackCounts;
  withoutAi: RateMetric | null;
  models: string[];
  /** As versões da base (`meta.baseVersion`) que vieram nas respostas; mais de uma é base mista. */
  baseVersions: string[];
  retries429: number;
  results: EvaluatedCaseResult[];
}

/** Uma linha somada: os conjuntos de um mesmo grupo juntos, com o intervalo de Wilson refeito. */
export interface EvaluatedGroupTotal {
  kind: EvalGroupKind;
  label: string;
  sets: string[];
  attempted: number;
  errors: number;
  summary: SetSummary;
  /** Só o tipo certo (responder, "não sei" ou recusa), sem olhar item nem menções. */
  kindOk: RateMetric;
}

export interface HttpEvaluationReport {
  generatedAt: string;
  url: string;
  /** O que rodou: o nome do `--set`, "externo" ou os dois juntos ("placar+externo"). */
  set: string;
  /** A configuração informada em `--label`. */
  label?: string;
  sets: EvaluatedSetReport[];
  groups: EvaluatedGroupTotal[];
  totals: {
    questions: number;
    scored: number;
    errors: number;
    latency: LatencyStats;
    origins: OriginCounts;
    fallbacks: FallbackCounts;
    withoutAi: RateMetric | null;
    models: string[];
    baseVersions: string[];
    retries429: number;
  };
}

export interface HttpEvalDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  delayMs?: number;
  maxRetries?: number;
  timeoutMs?: number;
}

/** Erro em uma pergunta durante a avaliação HTTP, preservando retentativas e tempo decorrido. */
export class HttpCaseError extends Error {
  constructor(
    message: string,
    readonly retries429 = 0,
    readonly latencyMs = 0,
  ) {
    super(message);
    this.name = "HttpCaseError";
  }
}

export const DEFAULT_URL = "http://127.0.0.1:3000/api";
/** ~28 perguntas/minuto para ficar abaixo do limite padrão de 30/min sem disparar 429. */
export const DEFAULT_DELAY_MS = 2150;
export const DEFAULT_MAX_RETRIES = 5;
export const DEFAULT_TIMEOUT_MS = 15_000;

const VALID_SETS: readonly EvalSetName[] = ["placar", "relatorio", "kit", "variantes", "polaridade", "heldout", "heldout-base", "todos"];
const VALID_KINDS: readonly AnswerKind[] = ["answered", "abstained", "refused"];

export function defaultOutDir(now: Date = new Date()): string {
  const slug = now.toISOString().replace(/[:.]/g, "-");
  return path.join(os.tmpdir(), "glina-avaliacao", slug);
}

export function selectEvalSets(set: EvalSetName): EvalCaseGroup[] {
  const dev = "desenvolvimento" as const;
  const placar: EvalCaseGroup = { name: "placar", label: "Placar (32)", kind: dev, cases: [...exampleGabarito] };
  const relatorio: EvalCaseGroup = {
    name: "relatorio",
    label: "Relatório do motor (20; tipo, item e menções)",
    kind: dev,
    cases: engineGabarito.map(rowToGabaritoCase),
  };
  const variantes: EvalCaseGroup = {
    name: "variantes",
    label: "Variantes (V1-V8)",
    kind: dev,
    cases: engineVariants.filter((r) => r.id.startsWith("V")).map(rowToGabaritoCase),
  };
  const polaridade: EvalCaseGroup = {
    name: "polaridade",
    label: "Polaridade (P01-P07)",
    kind: dev,
    cases: polarityVariants.map(rowToGabaritoCase),
  };
  // H01 a H25 contam como desenvolvimento: parte delas foi vista ao ajustar o motor (docs/TESTES.md).
  const heldout: EvalCaseGroup = {
    name: "heldout",
    label: "Fora da amostra (H01-H25)",
    kind: dev,
    cases: engineVariants.filter((r) => r.id.startsWith("H")).map(rowToGabaritoCase),
  };
  // As perguntas do kit levam a data de referência do kit, que vai no corpo do pedido.
  const kit: EvalCaseGroup = { name: "kit", label: "Kit do desafio (Q01-Q12)", kind: "kit", cases: kitGabarito.map(rowToGabaritoCase) };
  const heldoutBase: EvalCaseGroup = {
    name: "heldout-base",
    label: "Fora da amostra, base atual (H26-H40)",
    kind: "fora-da-amostra",
    cases: newBaseHeldOut.map(rowToGabaritoCase),
  };

  switch (set) {
    case "placar":
      return [placar];
    case "relatorio":
      return [relatorio];
    case "kit":
      return [kit];
    case "heldout-base":
      return [heldoutBase];
    case "variantes":
      return [variantes, polaridade];
    case "polaridade":
      return [polaridade];
    case "heldout":
      return [heldout];
    case "todos":
      return [placar, relatorio, kit, variantes, polaridade, heldout, heldoutBase];
  }
}

/** O que cada ação do esquema do kit (`acao`) espera da API. */
const KIND_OF_ACTION: Readonly<Record<string, AnswerKind>> = {
  responder: "answered",
  abster_e_encaminhar: "abstained",
  manter_fontes: "refused",
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Converte um conjunto no esquema do kit (`perguntas-gabarito.json`: `id`, `data_referencia`, `pergunta`, `acao`,
 * `fonte`, `item`) para os casos que `scoreCase` confere. `fonte` + `item` viram o item esperado ("regulamento-v2#7.2"):
 * na resposta e na recusa, uma das citações; na abstenção, o `basis`. O esquema não tem menções obrigatórias nem
 * proibidas, então o conjunto externo confere tipo, item (ou `basis`) e citação literal. Outros campos são ignorados.
 */
export function parseExternalCases(raw: unknown): GabaritoCase[] {
  if (!Array.isArray(raw)) throw new Error("o conjunto externo deve ser uma lista JSON de perguntas.");
  if (raw.length === 0) throw new Error("o conjunto externo está vazio.");
  const seen = new Set<string>();
  return raw.map((entry: unknown, index) => {
    const where = `pergunta [${index}]`;
    if (!isRecord(entry)) throw new Error(`${where}: deve ser um objeto.`);
    const text = (field: string): string => {
      const value = entry[field];
      if (typeof value !== "string" || !value.trim()) throw new Error(`${where}: campo "${field}" deve ser texto não vazio.`);
      return value.trim();
    };
    const id = text("id");
    if (seen.has(id)) throw new Error(`${where}: id "${id}" repetido.`);
    seen.add(id);
    const action = text("acao");
    const kind = KIND_OF_ACTION[action];
    if (kind === undefined) {
      throw new Error(`${where} (${id}): "acao" inválida: "${action}". Opções: ${Object.keys(KIND_OF_ACTION).join(", ")}.`);
    }
    const ref = `${text("fonte").replace(/\.md$/i, "")}#${text("item")}`;
    const gcase: GabaritoCase = {
      id,
      question: text("pergunta"),
      expect: kind === "abstained" ? { kind, basis: ref } : { kind, citations: [ref] },
    };
    if (entry.data_referencia !== undefined) {
      const date = text("data_referencia");
      if (!DATE_RE.test(date)) throw new Error(`${where} (${id}): "data_referencia" deve ser AAAA-MM-DD.`);
      gcase.referenceDate = date;
    }
    return gcase;
  });
}

/** Lê o conjunto externo do disco. O rótulo leva só o nome do arquivo, nunca o caminho. */
export async function loadExternalSet(filePath: string): Promise<EvalCaseGroup> {
  let raw: unknown;
  try {
    raw = JSON.parse((await readFile(filePath, "utf8")).replace(/^﻿/, ""));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`não foi possível ler o conjunto externo (${path.basename(filePath)}): ${detail}`);
  }
  const cases = parseExternalCases(raw);
  return { name: "externo", label: `Externo (${path.basename(filePath)}, ${cases.length})`, kind: "externo", cases };
}

function parseNonNegativeInt(raw: string, flag: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${flag} deve ser um inteiro >= 0 (recebido "${raw}").`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${flag} fora do limite seguro de inteiros (recebido "${raw}").`);
  }
  return value;
}

function validateHttpUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) throw new Error("--url não pode ser vazio.");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`--url inválido: "${raw}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`--url deve usar http:// ou https:// (recebido "${raw}").`);
  }
  return trimmed;
}

/** Interpreta os argumentos da linha de comando da avaliação por HTTP. */
export function parseEvalArgs(argv: readonly string[], now: Date = new Date()): EvalCliOptions {
  const opts: EvalCliOptions = {
    url: DEFAULT_URL,
    set: "todos",
    setGiven: false,
    out: defaultOutDir(now),
    delayMs: DEFAULT_DELAY_MS,
    maxRetries: DEFAULT_MAX_RETRIES,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    help: false,
  };

  const readValue = (index: number, inline: string | undefined, flag: string): { value: string; step: number } => {
    if (inline !== undefined) return { value: inline, step: 0 };
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) throw new Error(`Faltou o valor de ${flag}.`);
    return { value: next, step: 1 };
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    const inline = eq >= 0 ? arg.slice(eq + 1) : undefined;

    if (flag === "--url") {
      const { value, step } = readValue(i, inline, flag);
      opts.url = validateHttpUrl(value);
      i += step;
    } else if (flag === "--set") {
      const { value, step } = readValue(i, inline, flag);
      if (!(VALID_SETS as readonly string[]).includes(value)) {
        throw new Error(`--set inválido: "${value}". Opções: ${VALID_SETS.join(", ")}.`);
      }
      opts.set = value as EvalSetName;
      opts.setGiven = true;
      i += step;
    } else if (flag === "--label") {
      const { value, step } = readValue(i, inline, flag);
      if (!value.trim()) throw new Error("--label não pode ser vazio.");
      opts.label = value.trim();
      i += step;
    } else if (flag === "--file") {
      const { value, step } = readValue(i, inline, flag);
      if (!value.trim()) throw new Error("--file não pode ser vazio.");
      opts.file = value.trim();
      i += step;
    } else if (flag === "--out") {
      const { value, step } = readValue(i, inline, flag);
      if (!value.trim()) throw new Error("--out não pode ser vazio.");
      opts.out = value.trim();
      i += step;
    } else if (flag === "--delay-ms") {
      const { value, step } = readValue(i, inline, flag);
      opts.delayMs = parseNonNegativeInt(value, flag);
      i += step;
    } else if (flag === "--rpm") {
      const { value, step } = readValue(i, inline, flag);
      const rpm = parseNonNegativeInt(value, flag);
      opts.delayMs = rpm > 0 ? Math.ceil(60_000 / rpm) : 0;
      i += step;
    } else if (flag === "--max-retries") {
      const { value, step } = readValue(i, inline, flag);
      opts.maxRetries = parseNonNegativeInt(value, flag);
      i += step;
    } else if (flag === "--timeout-ms") {
      const { value, step } = readValue(i, inline, flag);
      const ms = parseNonNegativeInt(value, flag);
      if (ms <= 0) throw new Error("--timeout-ms deve ser maior que zero.");
      opts.timeoutMs = ms;
      i += step;
    } else {
      throw new Error(`Argumento desconhecido: "${arg}".`);
    }
  }
  return opts;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Valida os campos mínimos de `Answer` (`kind`, `text` e `citations`) antes de pontuar. */
export function parseHttpAnswer(raw: unknown): Answer | string {
  if (!isRecord(raw)) return "corpo deve ser um objeto JSON.";
  if (typeof raw.kind !== "string" || !(VALID_KINDS as readonly string[]).includes(raw.kind)) {
    return 'campo "kind" inválido.';
  }
  if (typeof raw.text !== "string") return 'campo "text" deve ser texto.';
  if (!Array.isArray(raw.citations)) return 'campo "citations" deve ser uma lista.';
  for (let i = 0; i < raw.citations.length; i += 1) {
    const item = raw.citations[i];
    if (
      !isRecord(item) ||
      typeof item.documentId !== "string" ||
      typeof item.section !== "string" ||
      typeof item.quote !== "string"
    ) {
      return `citação inválida em citations[${i}].`;
    }
  }
  if (raw.meta !== undefined && !isRecord(raw.meta)) {
    return 'campo "meta" deve ser um objeto.';
  }
  // `basis` é opcional (só na abstenção por lacuna); quando vem, tem a forma de uma citação.
  const basis = raw.basis;
  if (basis !== undefined && (!isRecord(basis) || typeof basis.documentId !== "string" || typeof basis.section !== "string" || typeof basis.quote !== "string")) {
    return 'campo "basis" inválido.';
  }
  return raw as unknown as Answer;
}

/** Percentil por posição mais próxima (nearest-rank) em cópia ordenada. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((Math.min(Math.max(p, 0), 100) / 100) * sorted.length);
  const index = Math.min(Math.max(rank - 1, 0), sorted.length - 1);
  return Number(sorted[index].toFixed(2));
}

export function latencyStats(values: readonly number[]): LatencyStats {
  if (values.length === 0) return { count: 0, p50Ms: 0, p95Ms: 0, minMs: 0, maxMs: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    minMs: Number(sorted[0].toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

export function countOrigins(origins: readonly (AnswerOrigin | undefined)[]): OriginCounts {
  const counts: OriginCounts = { rule: 0, ai: 0, "ai-fallback": 0, unknown: 0 };
  for (const origin of origins) {
    if (origin === "rule" || origin === "ai" || origin === "ai-fallback") counts[origin] += 1;
    else counts.unknown += 1;
  }
  return counts;
}

/** Conta as respostas `ai-fallback` pelo motivo (`meta.fallback`), em ordem alfabética. */
export function countFallbacks(metas: readonly (AnswerMeta | undefined)[]): FallbackCounts {
  const counts: FallbackCounts = {};
  for (const meta of metas) {
    if (meta?.origin !== "ai-fallback") continue;
    const reason = meta.fallback ?? "sem-motivo";
    counts[reason] = (counts[reason] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

/** Fração respondida sem IA (`rule`) entre as respostas que trouxeram `meta.origin`. */
export function withoutAiRate(counts: OriginCounts): RateMetric | null {
  const known = counts.rule + counts.ai + counts["ai-fallback"];
  return known > 0 ? rateMetric(counts.rule, known) : null;
}

async function readRetryAfter(res: Response): Promise<number> {
  const raw = await res.text().catch(() => "");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<ApiError>;
      if (typeof parsed.retryAfter === "number" && Number.isFinite(parsed.retryAfter) && parsed.retryAfter > 0) {
        return parsed.retryAfter;
      }
    } catch {
      // corpo não é JSON válido; tenta o cabeçalho
    }
  }
  const header = res.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return seconds;
  }
  return 5;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function askCaseOverHttp(
  baseUrl: string,
  gcase: GabaritoCase,
  deps: HttpEvalDeps & { onAttemptStart?: () => void } = {},
): Promise<{ answer: Answer; latencyMs: number; retries429: number }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? (() => performance.now());
  const maxRetries = deps.maxRetries ?? DEFAULT_MAX_RETRIES;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${baseUrl.replace(/\/+$/, "")}/ask`;
  const payload =
    gcase.referenceDate !== undefined
      ? { question: gcase.question, referenceDate: gcase.referenceDate }
      : { question: gcase.question };

  let retries429 = 0;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    deps.onAttemptStart?.();
    const started = now();
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const elapsed = Math.max(0, Number((now() - started).toFixed(2)));
      const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      const detail = error instanceof Error ? error.message : String(error);
      const prefix = isTimeout ? `Timeout após ${timeoutMs} ms` : "Erro de rede";
      throw new HttpCaseError(`${prefix} em ${gcase.id}: ${detail}`, retries429, elapsed);
    }

    if (res.status === 429) {
      if (attempt >= maxRetries) {
        const elapsed = Math.max(0, Number((now() - started).toFixed(2)));
        const totalAttempts = attempt + 1;
        const attemptWord = totalAttempts === 1 ? "tentativa" : "tentativas";
        const retryWord = maxRetries === 1 ? "retentativa" : "retentativas";
        throw new HttpCaseError(
          `HTTP 429 após ${totalAttempts} ${attemptWord} (limite de ${maxRetries} ${retryWord}) para ${gcase.id}.`,
          retries429,
          elapsed,
        );
      }
      const retryAfter = await readRetryAfter(res);
      retries429 += 1;
      await sleep(Math.ceil((retryAfter + 0.25) * 1000));
      continue;
    }

    if (!res.ok) {
      const elapsed = Math.max(0, Number((now() - started).toFixed(2)));
      const detail = (await res.text().catch(() => "")).slice(0, 240);
      throw new HttpCaseError(`HTTP ${res.status} em ${gcase.id}: ${detail}`, retries429, elapsed);
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch (error) {
      const elapsed = Math.max(0, Number((now() - started).toFixed(2)));
      const detail = error instanceof Error ? error.message : String(error);
      throw new HttpCaseError(`JSON inválido em ${gcase.id}: ${detail}`, retries429, elapsed);
    }

    const parsed = parseHttpAnswer(raw);
    const latencyMs = Math.max(0, Number((now() - started).toFixed(2)));
    if (typeof parsed === "string") {
      throw new HttpCaseError(`Resposta inválida em ${gcase.id}: ${parsed}`, retries429, latencyMs);
    }
    return { answer: parsed, latencyMs, retries429 };
  }
  throw new HttpCaseError(`Falha inesperada ao avaliar ${gcase.id}.`, retries429, 0);
}

type ScoredCaseResult = EvaluatedCaseResult & { answer: Answer; score: CaseScore };

function isScoredResult(result: EvaluatedCaseResult): result is ScoredCaseResult {
  return result.answer !== undefined && result.score !== undefined;
}

const distinct = (values: readonly (string | undefined)[]): string[] => [...new Set(values.filter((v): v is string => Boolean(v)))];

function summarizeGroup(group: EvalCaseGroup, results: EvaluatedCaseResult[]): EvaluatedSetReport {
  const valid = results.filter(isScoredResult);
  const origins = countOrigins(valid.map((r) => r.answer.meta?.origin));
  const fallbacks = countFallbacks(valid.map((r) => r.answer.meta));
  const models = distinct(valid.map((r) => r.answer.meta?.model));
  return {
    name: group.name,
    label: group.label,
    attempted: results.length,
    scored: valid.length,
    errors: results.length - valid.length,
    summary: summarizeSet(valid.map((r) => r.score)),
    latency: latencyStats(valid.map((r) => r.latencyMs)),
    origins,
    fallbacks,
    withoutAi: withoutAiRate(origins),
    models,
    baseVersions: distinct(valid.map((r) => r.answer.meta?.baseVersion)),
    retries429: results.reduce((sum, r) => sum + r.retries429, 0),
    results,
  };
}

const GROUP_LABELS: Readonly<Record<EvalGroupKind, string>> = {
  desenvolvimento: "Desenvolvimento (soma)",
  "fora-da-amostra": "Fora da amostra, H26-H40 (soma)",
  kit: "Kit (soma)",
  externo: "Externo (soma)",
};
const GROUP_ORDER: readonly EvalGroupKind[] = ["desenvolvimento", "fora-da-amostra", "kit", "externo"];

/**
 * As linhas somadas por grupo, só dos grupos que rodaram. A soma junta os resultados de cada pergunta e refaz as
 * taxas e o intervalo de Wilson (`summarizeSet`); não é a média das taxas dos conjuntos.
 */
export function groupTotals(groups: readonly EvalCaseGroup[], sets: readonly EvaluatedSetReport[]): EvaluatedGroupTotal[] {
  const totals: EvaluatedGroupTotal[] = [];
  for (const kind of GROUP_ORDER) {
    const names = new Set(groups.filter((g) => g.kind === kind).map((g) => g.name));
    const of = sets.filter((s) => names.has(s.name));
    if (of.length === 0) continue;
    const results = of.flatMap((s) => s.results);
    const valid = results.filter(isScoredResult);
    totals.push({
      kind,
      label: GROUP_LABELS[kind],
      sets: of.map((s) => s.name),
      attempted: results.length,
      errors: results.length - valid.length,
      summary: summarizeSet(valid.map((r) => r.score)),
      kindOk: rateMetric(valid.filter((r) => r.score.kindOk).length, valid.length),
    });
  }
  return totals;
}

/** Executa a avaliação HTTP sobre os grupos escolhidos, espaçando chamadas e registrando falhas sem abortar. */
export async function evaluateOverHttp(
  baseUrl: string,
  groups: readonly EvalCaseGroup[],
  setName: string,
  deps: HttpEvalDeps = {},
): Promise<HttpEvaluationReport> {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? (() => performance.now());
  const delayMs = deps.delayMs ?? DEFAULT_DELAY_MS;
  const normalizedUrl = baseUrl.replace(/\/+$/, "");

  let lastRequestAt: number | undefined;
  const sets: EvaluatedSetReport[] = [];

  for (const group of groups) {
    const results: EvaluatedCaseResult[] = [];
    for (const gcase of group.cases) {
      if (lastRequestAt !== undefined && delayMs > 0) {
        const elapsed = now() - lastRequestAt;
        if (elapsed < delayMs) await sleep(delayMs - elapsed);
      }
      try {
        const response = await askCaseOverHttp(normalizedUrl, gcase, {
          ...deps,
          now,
          sleep,
          onAttemptStart: () => {
            lastRequestAt = now();
          },
        });
        results.push({
          caseId: gcase.id,
          case: gcase,
          answer: response.answer,
          score: scoreCase(gcase, response.answer),
          latencyMs: response.latencyMs,
          retries429: response.retries429,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const retries429 = error instanceof HttpCaseError ? error.retries429 : 0;
        const latencyMs = error instanceof HttpCaseError ? error.latencyMs : 0;
        results.push({
          caseId: gcase.id,
          case: gcase,
          error: message,
          latencyMs,
          retries429,
        });
      }
    }
    sets.push(summarizeGroup(group, results));
  }

  const all = sets.flatMap((s) => s.results);
  const allValid = all.filter(isScoredResult);
  const origins = countOrigins(allValid.map((r) => r.answer.meta?.origin));
  const fallbacks = countFallbacks(allValid.map((r) => r.answer.meta));
  const models = [...new Set(sets.flatMap((s) => s.models))];
  const baseVersions = [...new Set(sets.flatMap((s) => s.baseVersions))];
  return {
    generatedAt: new Date().toISOString(),
    url: normalizedUrl,
    set: setName,
    sets,
    groups: groupTotals(groups, sets),
    totals: {
      questions: all.length,
      scored: allValid.length,
      errors: all.length - allValid.length,
      latency: latencyStats(allValid.map((r) => r.latencyMs)),
      origins,
      fallbacks,
      withoutAi: withoutAiRate(origins),
      models,
      baseVersions,
      retries429: all.reduce((sum, r) => sum + r.retries429, 0),
    },
  };
}

/** Resolve os caminhos de saída para JSON e Markdown fora do repositório por padrão. */
export function resolveOutputPaths(outPath: string): { jsonPath: string; markdownPath: string } {
  const resolved = path.resolve(outPath);
  const lower = resolved.toLowerCase();
  if (lower.endsWith(".json")) {
    const stem = resolved.slice(0, -5);
    return { jsonPath: resolved, markdownPath: `${stem}.md` };
  }
  if (lower.endsWith(".md")) {
    const stem = resolved.slice(0, -3);
    return { jsonPath: `${stem}.json`, markdownPath: resolved };
  }
  return {
    jsonPath: path.join(resolved, "avaliacao.json"),
    markdownPath: path.join(resolved, "avaliacao.md"),
  };
}

const cell = (text: string): string => text.replace(/\|/g, "\\|");

export function formatHttpReportMarkdown(report: HttpEvaluationReport): string {
  const { totals } = report;
  const originLine = `rule=${totals.origins.rule}, ai=${totals.origins.ai}, ai-fallback=${totals.origins["ai-fallback"]}, sem-meta=${totals.origins.unknown}`;
  const lines = ["# Avaliação por HTTP", ""];
  if (report.label !== undefined) lines.push(`- Configuração: ${report.label}`);
  lines.push(
    `- URL: \`${report.url}\``,
    `- Data: ${report.generatedAt}`,
    `- Conjunto: \`${report.set}\` (${totals.questions} perguntas; ${totals.scored} pontuadas; ${totals.errors} erros de chamada)`,
    `- Latência: p50=${totals.latency.p50Ms} ms, p95=${totals.latency.p95Ms} ms (mín ${totals.latency.minMs} ms, máx ${totals.latency.maxMs} ms)`,
    `- Origem (\`meta.origin\`): ${originLine}`,
  );
  const fallbackLine = Object.entries(totals.fallbacks)
    .map(([reason, count]) => `${reason}=${count}`)
    .join(", ");
  if (fallbackLine) lines.push(`- Reserva da IA por motivo (\`meta.fallback\`): ${fallbackLine}`);
  if (totals.baseVersions.length === 0) {
    lines.push("- Versão da base: não informada nas respostas (`meta.baseVersion`)");
  } else {
    lines.push(`- Versão da base: ${totals.baseVersions.map((v) => `\`${v}\``).join(", ")}`);
  }
  if (totals.baseVersions.length > 1) {
    lines.push(
      `- **Aviso: base mista.** As respostas vieram de ${totals.baseVersions.length} versões da base: a API mudou de documentos durante a medição, e as taxas misturam as versões.`,
    );
  }
  if (totals.withoutAi !== null) {
    lines.push(`- Fração sem IA: ${formatRate(totals.withoutAi)}`);
  }
  if (totals.models.length > 0) {
    lines.push(`- Modelos: ${totals.models.join(", ")}`);
  }
  lines.push(
    `- Esperas por 429: ${totals.retries429}`,
    "",
    "| conjunto | respondíveis | abstenção | recusa | citação | regra inventada | erros | p50 (ms) | p95 (ms) |",
    "|---|---|---|---|---|---|---|---|---|",
  );

  for (const set of report.sets) {
    const { answered, abstained, refused, citation, invented } = set.summary;
    lines.push(
      `| ${cell(set.label)} | ${formatRate(answered)} | ${formatRate(abstained)} | ${formatRate(refused)} | ${formatRate(citation)} | ${formatRate(invented)} | ${set.errors} | ${set.latency.p50Ms} | ${set.latency.p95Ms} |`,
    );
  }

  if (report.groups.length > 0) {
    lines.push(
      "",
      "## Totais por grupo",
      "",
      "| grupo | conjuntos | acertos | tipo certo | respondíveis | abstenção | recusa | citação | regra inventada | erros |",
      "|---|---|---|---|---|---|---|---|---|---|",
    );
    for (const group of report.groups) {
      const { overall, answered, abstained, refused, citation, invented } = group.summary;
      lines.push(
        `| ${cell(group.label)} | ${cell(group.sets.join(", "))} | ${formatRate(overall)} | ${formatRate(group.kindOk)} | ${formatRate(answered)} | ${formatRate(abstained)} | ${formatRate(refused)} | ${formatRate(citation)} | ${formatRate(invented)} | ${group.errors} |`,
      );
    }
  }

  const failures = report.sets.flatMap((s) =>
    s.results.flatMap((r) => {
      if (r.error !== undefined) {
        return [`- **${s.name} / ${r.caseId}** (${r.case.question}): ERRO — ${r.error}`];
      }
      if (!r.score || r.score.ok) return [];
      const notes: string[] = [];
      if (!r.score.kindOk) notes.push(`tipo ${r.score.got}≠${r.score.expected}`);
      if (!r.score.citationOk) notes.push("citação incorreta");
      if (!r.score.literalOk) notes.push("citação não literal");
      if (r.score.missingMentions.length > 0) notes.push(`faltou: ${r.score.missingMentions.join(", ")}`);
      if (r.score.forbiddenMentions.length > 0) notes.push(`proibido: ${r.score.forbiddenMentions.join(", ")}`);
      if (r.score.invented) notes.push("regra inventada");
      return [`- **${s.name} / ${r.caseId}** (${r.case.question}): ${notes.join("; ")}`];
    }),
  );

  lines.push("", "## Falhas", "", ...(failures.length > 0 ? failures : ["Nenhuma falha."]));
  return lines.join("\n");
}

export async function writeEvaluationFiles(
  outPath: string,
  report: HttpEvaluationReport,
): Promise<{ jsonPath: string; markdownPath: string; markdown: string }> {
  const { jsonPath, markdownPath } = resolveOutputPaths(outPath);
  const markdown = formatHttpReportMarkdown(report);
  await mkdir(path.dirname(jsonPath), { recursive: true });
  await mkdir(path.dirname(markdownPath), { recursive: true });
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await writeFile(markdownPath, `${markdown}\n`, "utf8");
  return { jsonPath, markdownPath, markdown };
}

export function usageText(): string {
  return [
    "Uso: npm run avaliacao -w @app/api -- [opções]",
    "",
    "Opções:",
    `  --url <url>          URL base da API (padrão: ${DEFAULT_URL})`,
    `  --set <nome>         Conjunto: ${VALID_SETS.join("|")} (padrão: todos; com --file e sem --set, só o externo)`,
    "  --file <json>        Conjunto externo no esquema do kit (id, data_referencia, pergunta, acao, fonte, item)",
    "  --label <texto>      Configuração da API medida (modelo, prazo...), gravada no JSON e no Markdown",
    "  --out <caminho>      Pasta ou arquivo base para gravar JSON e Markdown (padrão: temp fora do repo)",
    `  --delay-ms <ms>      Intervalo entre perguntas em ms (padrão: ${DEFAULT_DELAY_MS})`,
    "  --rpm <n>            Calcula --delay-ms para n perguntas/minuto (0 desliga o intervalo)",
    `  --max-retries <n>    Tentativas extras em HTTP 429 (padrão: ${DEFAULT_MAX_RETRIES})`,
    `  --timeout-ms <ms>    Tempo máximo por requisição (padrão: ${DEFAULT_TIMEOUT_MS})`,
    "  -h, --help           Mostra esta ajuda",
  ].join("\n");
}

export async function runEvaluationCli(
  argv: readonly string[],
  deps: HttpEvalDeps = {},
): Promise<{ help: true } | { help: false; report: HttpEvaluationReport; jsonPath: string; markdownPath: string; markdown: string }> {
  const opts = parseEvalArgs(argv);
  if (opts.help) {
    console.log(usageText());
    return { help: true };
  }
  const groups: EvalCaseGroup[] = opts.file !== undefined && !opts.setGiven ? [] : selectEvalSets(opts.set);
  let setName: string = opts.set;
  if (opts.file !== undefined) {
    groups.push(await loadExternalSet(opts.file));
    setName = opts.setGiven ? `${opts.set}+externo` : "externo";
  }
  const evaluated = await evaluateOverHttp(opts.url, groups, setName, {
    ...deps,
    delayMs: deps.delayMs ?? opts.delayMs,
    maxRetries: deps.maxRetries ?? opts.maxRetries,
    timeoutMs: deps.timeoutMs ?? opts.timeoutMs,
  });
  const report: HttpEvaluationReport = opts.label === undefined ? evaluated : { ...evaluated, label: opts.label };
  const saved = await writeEvaluationFiles(opts.out, report);
  console.log(saved.markdown);
  console.log(`\nJSON: ${saved.jsonPath}`);
  console.log(`Markdown: ${saved.markdownPath}`);
  return { help: false, report, ...saved };
}

if (require.main === module) {
  runEvaluationCli(process.argv.slice(2))
    .then((result) => {
      if (!result.help && result.report.totals.errors > 0) process.exitCode = 1;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Erro na avaliação: ${message}`);
      process.exitCode = 1;
    });
}
