import { IA_FAILURE_REASONS } from "./ia";
import type { IaFailureReason, IaMeta, IaParsed, IaProviderTry } from "./ia";

/**
 * CONTRATO INTERNO entre a API e o serviço de IA (POST /v1/incident), na rede interna do Docker.
 *
 * A API monta o resumo agregado da janela e o alerta determinístico por modelo fixo. A IA recebe só esse resumo
 * estruturado (nunca logs crus, IP completo ou texto de pergunta) e reescreve as frases das mesmas seções
 * (`what`, `where`, `now`). A API confere números, redes e comandos antes de aceitar; falhou, cai no modelo fixo.
 */

export type IncidentSeverity = "none" | "low" | "medium" | "high";
export type IncidentSource = "template" | "ai";
export type IncidentEventType = "rate_limited" | "bad_request" | "not_found" | "refused" | "suspicious" | "server_error";
export type IncidentAlertType = "scan" | "brute_force" | "injection";

export const INCIDENT_SEVERITIES: readonly IncidentSeverity[] = ["none", "low", "medium", "high"];
export const INCIDENT_SOURCES: readonly IncidentSource[] = ["template", "ai"];
export const INCIDENT_EVENT_TYPES: readonly IncidentEventType[] = [
  "rate_limited",
  "bad_request",
  "not_found",
  "refused",
  "suspicious",
  "server_error",
];
export const INCIDENT_ALERT_TYPES: readonly IncidentAlertType[] = ["scan", "brute_force", "injection"];

export const INCIDENT_LIMITS = { top: 5, items: 12, line: 400 } as const;

export interface IncidentTopNetwork {
  /** Rede truncada (/24 ou /48) ou "unknown". */
  ip: string;
  events: number;
}

/** Resumo agregado da janela de segurança, sem logs crus nem IP completo. */
export interface IncidentSecuritySummary {
  from: string;
  to: string;
  events: Record<IncidentEventType, number>;
  alerts: Record<IncidentAlertType, number>;
  ips: number;
  top: IncidentTopNetwork[];
}

/** As três seções legíveis do alerta de incidente. */
export interface IncidentSections {
  what: string[];
  where: string[];
  now: string[];
}

/** Resposta pública de GET /api/security/incident. */
export interface IncidentReport extends IncidentSections {
  generatedAt: string;
  severity: IncidentSeverity;
  windowMinutes: number;
  source: IncidentSource;
}

/** Corpo de POST /v1/incident. */
export interface IaIncidentRequest {
  requestId: string;
  severity: IncidentSeverity;
  windowMinutes: number;
  summary: IncidentSecuritySummary;
  template: IncidentSections;
  deadlineMs: number;
}

/** Resposta de POST /v1/incident quando a IA reescreveu as seções. */
export interface IaIncidentResponseOk extends IncidentSections {
  status: "ok";
  meta: IaMeta;
}

/** Resposta de POST /v1/incident quando a IA não conseguiu (HTTP 200). A API usa o modelo fixo. */
export interface IaIncidentResponseFailed {
  status: "failed";
  reason: IaFailureReason;
}

export type IaIncidentResponse = IaIncidentResponseOk | IaIncidentResponseFailed;

class Invalid extends Error {}

const fail = (path: string, problem: string): never => {
  throw new Invalid(`${path} ${problem}`);
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function record(v: unknown, path: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isRecord(v)) return fail(path, "must be an object.");
  for (const key of Object.keys(v)) if (!allowed.includes(key)) fail(`${path}.${key}`, "is not a known field.");
  return v;
}

function text(v: unknown, path: string): string {
  if (typeof v !== "string" || !v.trim()) return fail(path, "must be non-empty text.");
  return v;
}

function isoTimestamp(v: unknown, path: string): string {
  const s = text(v, path);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(s) || Number.isNaN(Date.parse(s))) {
    fail(path, "must be an ISO 8601 timestamp.");
  }
  return s;
}

function num(v: unknown, path: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fail(path, "must be a finite number.");
  return v;
}

function nonNegative(v: unknown, path: string): number {
  const n = num(v, path);
  if (n < 0) fail(path, "must not be negative.");
  return n;
}

function integer(v: unknown, path: string, min: number): number {
  const n = num(v, path);
  if (!Number.isInteger(n) || n < min) fail(path, `must be an integer of at least ${min}.`);
  return n;
}

function oneOf<T extends string>(v: unknown, path: string, options: readonly T[]): T {
  if (typeof v !== "string" || !(options as readonly string[]).includes(v)) return fail(path, `must be one of ${options.join(", ")}.`);
  return v as T;
}

function list<T>(v: unknown, path: string, each: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(v)) return fail(path, "must be a list.");
  return v.map((item, i) => each(item, `${path}[${i}]`));
}

/** Rede truncada (/24 no IPv4 ou /48 no IPv6) ou "unknown": nunca aceita IP completo. */
function truncatedNetwork(v: unknown, path: string): string {
  const s = text(v, path);
  if (s === "unknown") return s;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.0\/24$/.exec(s);
  if (v4 && [v4[1], v4[2], v4[3]].every((part) => Number(part) >= 0 && Number(part) <= 255)) return s;
  if (/^[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){2}::\/48$/i.test(s)) return s;
  return fail(path, "must be a truncated network (/24 or /48) or unknown.");
}

function sectionLines(v: unknown, path: string): string[] {
  const lines = list(v, path, (item, itemPath) => {
    const s = text(item, itemPath);
    if (s.length > INCIDENT_LIMITS.line) fail(itemPath, `must have at most ${INCIDENT_LIMITS.line} characters.`);
    return s;
  });
  if (lines.length === 0) fail(path, "must not be empty.");
  if (lines.length > INCIDENT_LIMITS.items) fail(path, `must have at most ${INCIDENT_LIMITS.items} items.`);
  return lines;
}

function sections(v: unknown, path: string): IncidentSections {
  const body = record(v, path, ["what", "where", "now"]);
  return {
    what: sectionLines(body.what, `${path}.what`),
    where: sectionLines(body.where, `${path}.where`),
    now: sectionLines(body.now, `${path}.now`),
  };
}

function countsRecord<K extends string>(v: unknown, path: string, keys: readonly K[]): Record<K, number> {
  const body = record(v, path, keys);
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = integer(body[key], `${path}.${key}`, 0);
  return out;
}

function topNetwork(v: unknown, path: string): IncidentTopNetwork {
  const body = record(v, path, ["ip", "events"]);
  return {
    ip: truncatedNetwork(body.ip, `${path}.ip`),
    events: integer(body.events, `${path}.events`, 1),
  };
}

function summaryRecord(v: unknown, path: string): IncidentSecuritySummary {
  const body = record(v, path, ["from", "to", "events", "alerts", "ips", "top"]);
  const top = list(body.top, `${path}.top`, topNetwork);
  if (top.length > INCIDENT_LIMITS.top) fail(`${path}.top`, `must have at most ${INCIDENT_LIMITS.top} networks.`);
  return {
    from: isoTimestamp(body.from, `${path}.from`),
    to: isoTimestamp(body.to, `${path}.to`),
    events: countsRecord(body.events, `${path}.events`, INCIDENT_EVENT_TYPES),
    alerts: countsRecord(body.alerts, `${path}.alerts`, INCIDENT_ALERT_TYPES),
    ips: integer(body.ips, `${path}.ips`, 0),
    top,
  };
}

function providerTry(v: unknown, path: string): IaProviderTry {
  const t = record(v, path, ["name", "status"]);
  return { name: text(t.name, `${path}.name`), status: text(t.status, `${path}.status`) };
}

function meta(v: unknown, path: string): IaMeta {
  const m = record(v, path, ["provider", "model", "latencyMs", "attempts", "tried"]);
  return {
    provider: text(m.provider, `${path}.provider`),
    model: text(m.model, `${path}.model`),
    latencyMs: nonNegative(m.latencyMs, `${path}.latencyMs`),
    attempts: integer(m.attempts, `${path}.attempts`, 1),
    tried: list(m.tried, `${path}.tried`, providerTry),
  };
}

function run<T>(build: () => T): IaParsed<T> {
  try {
    return { ok: true, value: build() };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

const REQUEST_FIELDS = ["requestId", "severity", "windowMinutes", "summary", "template", "deadlineMs"] as const;
const OK_FIELDS = ["status", "what", "where", "now", "meta"] as const;
const FAILED_FIELDS = ["status", "reason"] as const;

export function parseIaIncidentRequest(json: unknown): IaParsed<IaIncidentRequest> {
  return run(() => {
    const body = record(json, "request", REQUEST_FIELDS);
    return {
      requestId: text(body.requestId, "request.requestId"),
      severity: oneOf(body.severity, "request.severity", INCIDENT_SEVERITIES),
      windowMinutes: integer(body.windowMinutes, "request.windowMinutes", 1),
      summary: summaryRecord(body.summary, "request.summary"),
      template: sections(body.template, "request.template"),
      deadlineMs: integer(body.deadlineMs, "request.deadlineMs", 1),
    };
  });
}

/** Valida a resposta de POST /v1/incident. Qualquer campo fora do contrato vira erro, nunca exceção. */
export function parseIaIncidentResponse(json: unknown): IaParsed<IaIncidentResponse> {
  return run((): IaIncidentResponse => {
    if (!isRecord(json)) return fail("response", "must be an object.");
    const status = oneOf(json.status, "response.status", ["ok", "failed"] as const);
    if (status === "failed") {
      const body = record(json, "response", FAILED_FIELDS);
      return { status, reason: oneOf(body.reason, "response.reason", IA_FAILURE_REASONS) };
    }
    const body = record(json, "response", OK_FIELDS);
    return {
      status,
      what: sectionLines(body.what, "response.what"),
      where: sectionLines(body.where, "response.where"),
      now: sectionLines(body.now, "response.now"),
      meta: meta(body.meta, "response.meta"),
    };
  });
}
