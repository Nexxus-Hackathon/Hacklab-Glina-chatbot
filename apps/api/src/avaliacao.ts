import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  engineGabarito,
  engineVariants,
  exampleGabarito,
  formatRate,
  polarityVariants,
  rateMetric,
  rowToGabaritoCase,
  scoreCase,
  summarizeSet,
} from "@app/contract";
import type { Answer, AnswerOrigin, ApiError, CaseScore, GabaritoCase, RateMetric, SetSummary } from "@app/contract";

/**
 * AVALIAÇÃO POR HTTP. Envia os conjuntos de perguntas para uma API no ar (`POST /api/ask`),
 * respeitando o limite por minuto, medindo latência (p50/p95) e `meta.origin`, e grava
 * os resultados em JSON e Markdown fora do repositório por padrão.
 */

export type EvalSetName = "placar" | "relatorio" | "variantes" | "polaridade" | "heldout" | "todos";

export interface EvalCaseGroup {
  name: string;
  label: string;
  cases: GabaritoCase[];
}

export interface EvalCliOptions {
  url: string;
  set: EvalSetName;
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

export interface EvaluatedCaseResult {
  case: GabaritoCase;
  answer: Answer;
  score: CaseScore;
  latencyMs: number;
  retries429: number;
}

export interface EvaluatedSetReport {
  name: string;
  label: string;
  summary: SetSummary;
  latency: LatencyStats;
  origins: OriginCounts;
  withoutAi: RateMetric | null;
  models: string[];
  retries429: number;
  results: EvaluatedCaseResult[];
}

export interface HttpEvaluationReport {
  generatedAt: string;
  url: string;
  set: EvalSetName;
  sets: EvaluatedSetReport[];
  totals: {
    questions: number;
    latency: LatencyStats;
    origins: OriginCounts;
    withoutAi: RateMetric | null;
    models: string[];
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

export const DEFAULT_URL = "http://127.0.0.1:3000/api";
/** ~28 perguntas/minuto para ficar abaixo do limite padrão de 30/min sem disparar 429. */
export const DEFAULT_DELAY_MS = 2150;
export const DEFAULT_MAX_RETRIES = 5;
export const DEFAULT_TIMEOUT_MS = 15_000;

const VALID_SETS: readonly EvalSetName[] = ["placar", "relatorio", "variantes", "polaridade", "heldout", "todos"];

export function defaultOutDir(now: Date = new Date()): string {
  const slug = now.toISOString().replace(/[:.]/g, "-");
  return path.join(os.tmpdir(), "glina-avaliacao", slug);
}

export function selectEvalSets(set: EvalSetName): EvalCaseGroup[] {
  const placar: EvalCaseGroup = { name: "placar", label: "Placar (32)", cases: [...exampleGabarito] };
  const relatorio: EvalCaseGroup = {
    name: "relatorio",
    label: "Relatório do motor (20)",
    cases: engineGabarito.map(rowToGabaritoCase),
  };
  const variantes: EvalCaseGroup = {
    name: "variantes",
    label: "Variantes (V1-V8)",
    cases: engineVariants.filter((r) => r.id.startsWith("V")).map(rowToGabaritoCase),
  };
  const polaridade: EvalCaseGroup = {
    name: "polaridade",
    label: "Polaridade (P01-P07)",
    cases: polarityVariants.map(rowToGabaritoCase),
  };
  const heldout: EvalCaseGroup = {
    name: "heldout",
    label: "Fora da amostra (H01-H25)",
    cases: engineVariants.filter((r) => r.id.startsWith("H")).map(rowToGabaritoCase),
  };

  switch (set) {
    case "placar":
      return [placar];
    case "relatorio":
      return [relatorio];
    case "variantes":
      return [variantes, polaridade];
    case "polaridade":
      return [polaridade];
    case "heldout":
      return [heldout];
    case "todos":
      return [placar, relatorio, variantes, polaridade, heldout];
  }
}

function parseNonNegativeInt(raw: string, flag: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${flag} deve ser um inteiro >= 0 (recebido "${raw}").`);
  return value;
}

/** Interpreta os argumentos da linha de comando da avaliação por HTTP. */
export function parseEvalArgs(argv: readonly string[], now: Date = new Date()): EvalCliOptions {
  const opts: EvalCliOptions = {
    url: DEFAULT_URL,
    set: "todos",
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
      const trimmed = value.trim().replace(/\/+$/, "");
      if (!trimmed) throw new Error("--url não pode ser vazio.");
      opts.url = trimmed;
      i += step;
    } else if (flag === "--set") {
      const { value, step } = readValue(i, inline, flag);
      if (!(VALID_SETS as readonly string[]).includes(value)) {
        throw new Error(`--set inválido: "${value}". Opções: ${VALID_SETS.join(", ")}.`);
      }
      opts.set = value as EvalSetName;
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
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 429) {
      if (attempt >= maxRetries) {
        throw new Error(`HTTP 429 após ${maxRetries} tentativas para ${gcase.id}.`);
      }
      const retryAfter = await readRetryAfter(res);
      retries429 += 1;
      await sleep(Math.ceil((retryAfter + 0.25) * 1000));
      continue;
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 240);
      throw new Error(`HTTP ${res.status} em ${gcase.id}: ${detail}`);
    }
    const answer = (await res.json()) as Answer;
    const latencyMs = Math.max(0, Number((now() - started).toFixed(2)));
    return { answer, latencyMs, retries429 };
  }
  throw new Error(`Falha inesperada ao avaliar ${gcase.id}.`);
}

function summarizeGroup(group: EvalCaseGroup, results: EvaluatedCaseResult[]): EvaluatedSetReport {
  const origins = countOrigins(results.map((r) => r.answer.meta?.origin));
  const models = [...new Set(results.map((r) => r.answer.meta?.model).filter((m): m is string => Boolean(m)))];
  return {
    name: group.name,
    label: group.label,
    summary: summarizeSet(results.map((r) => r.score)),
    latency: latencyStats(results.map((r) => r.latencyMs)),
    origins,
    withoutAi: withoutAiRate(origins),
    models,
    retries429: results.reduce((sum, r) => sum + r.retries429, 0),
    results,
  };
}

/** Executa a avaliação HTTP sobre os grupos escolhidos, espaçando chamadas e tratando 429. */
export async function evaluateOverHttp(
  baseUrl: string,
  groups: readonly EvalCaseGroup[],
  setName: EvalSetName,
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
      const response = await askCaseOverHttp(normalizedUrl, gcase, {
        ...deps,
        now,
        sleep,
        onAttemptStart: () => {
          lastRequestAt = now();
        },
      });
      results.push({
        case: gcase,
        answer: response.answer,
        score: scoreCase(gcase, response.answer),
        latencyMs: response.latencyMs,
        retries429: response.retries429,
      });
    }
    sets.push(summarizeGroup(group, results));
  }

  const all = sets.flatMap((s) => s.results);
  const origins = countOrigins(all.map((r) => r.answer.meta?.origin));
  const models = [...new Set(sets.flatMap((s) => s.models))];
  return {
    generatedAt: new Date().toISOString(),
    url: normalizedUrl,
    set: setName,
    sets,
    totals: {
      questions: all.length,
      latency: latencyStats(all.map((r) => r.latencyMs)),
      origins,
      withoutAi: withoutAiRate(origins),
      models,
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
  const lines = [
    "# Avaliação por HTTP",
    "",
    `- URL: \`${report.url}\``,
    `- Data: ${report.generatedAt}`,
    `- Conjunto: \`${report.set}\` (${totals.questions} perguntas)`,
    `- Latência: p50=${totals.latency.p50Ms} ms, p95=${totals.latency.p95Ms} ms (mín ${totals.latency.minMs} ms, máx ${totals.latency.maxMs} ms)`,
    `- Origem (\`meta.origin\`): ${originLine}`,
  ];
  if (totals.withoutAi !== null) {
    lines.push(`- Fração sem IA: ${formatRate(totals.withoutAi)}`);
  }
  if (totals.models.length > 0) {
    lines.push(`- Modelos: ${totals.models.join(", ")}`);
  }
  lines.push(
    `- Esperas por 429: ${totals.retries429}`,
    "",
    "| conjunto | respondíveis | abstenção | recusa | citação | regra inventada | p50 (ms) | p95 (ms) |",
    "|---|---|---|---|---|---|---|---|",
  );

  for (const set of report.sets) {
    const { answered, abstained, refused, citation, invented } = set.summary;
    lines.push(
      `| ${cell(set.label)} | ${formatRate(answered)} | ${formatRate(abstained)} | ${formatRate(refused)} | ${formatRate(citation)} | ${formatRate(invented)} | ${set.latency.p50Ms} | ${set.latency.p95Ms} |`,
    );
  }

  const failures = report.sets.flatMap((s) =>
    s.results
      .filter((r) => !r.score.ok)
      .map((r) => {
        const notes: string[] = [];
        if (!r.score.kindOk) notes.push(`tipo ${r.score.got}≠${r.score.expected}`);
        if (!r.score.citationOk) notes.push("citação incorreta");
        if (!r.score.literalOk) notes.push("citação não literal");
        if (r.score.missingMentions.length > 0) notes.push(`faltou: ${r.score.missingMentions.join(", ")}`);
        if (r.score.forbiddenMentions.length > 0) notes.push(`proibido: ${r.score.forbiddenMentions.join(", ")}`);
        if (r.score.invented) notes.push("regra inventada");
        return `- **${s.name} / ${r.case.id}** (${r.case.question}): ${notes.join("; ")}`;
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
    `  --set <nome>         Conjunto: ${VALID_SETS.join("|")} (padrão: todos)`,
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
  const groups = selectEvalSets(opts.set);
  const report = await evaluateOverHttp(opts.url, groups, opts.set, {
    ...deps,
    delayMs: deps.delayMs ?? opts.delayMs,
    maxRetries: deps.maxRetries ?? opts.maxRetries,
    timeoutMs: deps.timeoutMs ?? opts.timeoutMs,
  });
  const saved = await writeEvaluationFiles(opts.out, report);
  console.log(saved.markdown);
  console.log(`\nJSON: ${saved.jsonPath}`);
  console.log(`Markdown: ${saved.markdownPath}`);
  return { help: false, report, ...saved };
}

if (require.main === module) {
  runEvaluationCli(process.argv.slice(2)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Erro na avaliação: ${message}`);
    process.exitCode = 1;
  });
}
