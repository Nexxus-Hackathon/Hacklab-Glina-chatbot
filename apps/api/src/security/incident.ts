import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { Logger } from "@nestjs/common";
import type {
  IaIncidentRequest,
  IncidentReport,
  IncidentSections,
  IncidentSecuritySummary,
  IncidentSeverity,
} from "@app/contract";
import { abortable } from "../ia/client";
import type { IncidentIaClient } from "../ia/incident";
import type { SecurityMonitor } from "./monitor";

/**
 * ALERTA DE INCIDENTE LEGÍVEL.
 *
 * 1. A partir do resumo da janela (`summarizeSecurity`), monta sempre o modelo fixo determinístico em português
 *    (`gravidade`, `what` = "O que houve", `where` = "Onde olhar", `now` = "O que fazer agora"), sem IP completo e
 *    sem texto de pergunta.
 * 2. Com `LLM_ENABLED=1` e o serviço de IA no ar, envia só o resumo estruturado + modelo fixo para `POST /v1/incident`
 *    (prazo de 10 s, cache de 5 min) e confere estritamente as frases reescritas: nenhum número fora do resumo, nenhuma
 *    rede nova ou IP completo e nenhum comando inventado. Falhou qualquer etapa, devolve o modelo fixo.
 */

export const INCIDENT_SERVICE = Symbol("INCIDENT_SERVICE");

/**
 * Prazo máximo da chamada à IA para reescrever o alerta (10 segundos). Cabem duas tentativas do modelo, a segunda com
 * o motivo da recusa da primeira. Quem lê o alerta é a pessoa de plantão, e a reescrita aceita fica 5 minutos em cache.
 */
export const INCIDENT_IA_TIMEOUT_MS = 10_000;

/** Tempo de cache para o alerta reescrito quando o resumo não mudou (5 minutos). */
export const INCIDENT_CACHE_TTL_MS = 5 * 60_000;

export const SEVERITY_LABEL_PT: Record<IncidentSeverity, string> = {
  none: "nenhum",
  low: "baixo",
  medium: "médio",
  high: "alto",
};

/** Comandos concretos permitidos nas orientações de investigação (`Onde olhar`). */
export const INCIDENT_ALLOWED_COMMANDS = [
  "docker compose logs --since 1h api | grep -E 'security_alert|security_event'",
  "docker compose logs --since 1h api | grep -E 'server_error|Error|Exception'",
  "docker compose logs --since 1h api | grep '\"type\":\"answer\"'",
  "docker compose logs api | grep '\"type\":\"answer\"'",
  "docker compose logs --since 1h api | grep security_alert",
  "docker compose logs --since 1h api | grep security_event",
  "docker compose logs api | grep security_alert",
  "docker compose logs api | grep security_event",
] as const;

const plural = (n: number, singular: string, many: string): string => (n === 1 ? singular : many);

function sum(values: number[]): number {
  return values.reduce((acc, n) => acc + n, 0);
}

/** Duração da janela do resumo, em minutos (arredondada, mínimo 1). */
export function summaryWindowMinutes(summary: IncidentSecuritySummary): number {
  const from = Date.parse(summary.from);
  const to = Date.parse(summary.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 60;
  return Math.max(1, Math.round((to - from) / 60_000));
}

/** Calcula a gravidade determinística a partir das contagens de eventos e alertas do resumo. */
export function incidentSeverity(summary: IncidentSecuritySummary): IncidentSeverity {
  const totalEvents = sum(Object.values(summary.events));
  const alertValues = Object.values(summary.alerts);
  const totalAlerts = sum(alertValues);
  const alertKinds = alertValues.filter((n) => n > 0).length;

  if (totalEvents === 0 && totalAlerts === 0) return "none";
  if (summary.events.server_error > 0 || summary.alerts.injection > 0 || alertKinds >= 2 || totalAlerts >= 2) return "high";
  if (totalAlerts >= 1 || summary.events.suspicious > 0 || summary.events.rate_limited >= 5 || summary.events.refused >= 5 || totalEvents >= 20) {
    return "medium";
  }
  return "low";
}

export interface IncidentTemplate {
  severity: IncidentSeverity;
  windowMinutes: number;
  sections: IncidentSections;
}

/** Monta o alerta determinístico por modelo fixo em português a partir do resumo da janela. */
export function buildIncidentTemplate(summary: IncidentSecuritySummary): IncidentTemplate {
  const severity = incidentSeverity(summary);
  const windowMinutes = summaryWindowMinutes(summary);

  if (severity === "none") {
    return {
      severity,
      windowMinutes,
      sections: {
        what: [
          `Nenhum evento ou alerta de segurança registrado nos últimos ${windowMinutes} minutos.`,
          "Contagens na janela: 0 varreduras (404: 0), 0 forças brutas (400: 0, 429: 0), 0 injeções/suspeitos (0), 0 recusas por manipulação e 0 erros 500.",
          "Redes distintas na janela: 0.",
        ],
        where: [
          "Para confirmar ausência de alertas recentes: docker compose logs --since 1h api | grep -E 'security_alert|security_event'.",
          "Campos principais nos logs JSON: type, event, alert, ip (truncado), path, status e reason.",
        ],
        now: ["Nenhuma ação imediata necessária; manter o monitoramento padrão."],
      },
    };
  }

  const totalEvents = sum(Object.values(summary.events));
  const totalAlerts = sum(Object.values(summary.alerts));

  const what: string[] = [
    `Nos últimos ${windowMinutes} minutos, foram registrados ${totalEvents} ${plural(totalEvents, "evento", "eventos")} de segurança e ${totalAlerts} ${plural(totalAlerts, "alerta", "alertas")} em ${summary.ips} ${plural(summary.ips, "rede distinta", "redes distintas")}.`,
    `Alertas disparados: ${summary.alerts.scan} de varredura (scan), ${summary.alerts.brute_force} de força bruta (brute_force) e ${summary.alerts.injection} de injeção (injection).`,
    `Eventos por tipo: ${summary.events.not_found} not_found (404), ${summary.events.bad_request} bad_request (400), ${summary.events.rate_limited} rate_limited (429), ${summary.events.suspicious} suspicious (injeção/varredura), ${summary.events.refused} refused (recusas) e ${summary.events.server_error} server_error (500).`,
  ];
  if (summary.top.length > 0) {
    what.push(`Redes com mais eventos (IP truncado): ${summary.top.map((t) => `${t.ip} (${t.events})`).join(", ")}.`);
  }

  const where: string[] = [
    "Ver alertas disparados: docker compose logs api | grep security_alert (filtrar por alert, ip, counts e blocked).",
    "Ver eventos da janela: docker compose logs --since 1h api | grep security_event (filtrar por event, ip, path, status e patterns).",
  ];
  if (summary.events.refused > 0 || summary.events.suspicious > 0) {
    where.push('Ver recusas e padrões suspeitos sem expor perguntas: docker compose logs --since 1h api | grep \'"type":"answer"\' (filtrar por reason, suspicious, ip e questionHmac).');
  }
  if (summary.events.server_error > 0) {
    where.push("Ver erros internos 500: docker compose logs --since 1h api | grep -E 'server_error|Error|Exception' (conferir status 500 e path).");
  }

  const now: string[] = [];
  if (summary.alerts.scan > 0 || summary.events.not_found > 0) {
    now.push("Varredura: conferir o firewall do provedor e garantir que as portas 8080 e 3000 estejam fechadas fora do proxy reverso.");
  }
  if (summary.alerts.brute_force > 0 || summary.events.rate_limited > 0 || summary.events.bad_request >= 10) {
    now.push("Força bruta / rajada 400-429: considerar ativar SECURITY_BLOCK=1 com TRUST_PROXY configurado corretamente, para não bloquear o IP do proxy.");
  }
  if (summary.alerts.injection > 0 || summary.events.suspicious > 0) {
    now.push("Injeção / padrão suspeito: conferir que só há consultas parametrizadas no banco (apps/api/src/items.store.ts) e que nenhuma resposta 500 apareceu junto dos payloads.");
  }
  if (summary.events.refused > 0) {
    now.push("Recusas por manipulação: revisar o campo reason nos eventos refused; o motor determinístico bloqueou a tentativa antes de responder.");
  }
  if (summary.events.server_error > 0) {
    now.push("Erro 500: ver imediatamente o log de erro da API para identificar a rota em path e a exceção interna.");
  }
  if (now.length === 0) {
    now.push("Baixo volume de erros 400: acompanhar os eventos bad_request em security_event para verificar falhas pontuais de cliente.");
  }

  return { severity, windowMinutes, sections: { what, where, now } };
}

/** Formata o alerta em Markdown legível e determinístico (sem data variável) para documentação e simulação. */
export function formatIncidentMarkdown(report: Omit<IncidentReport, "generatedAt"> | IncidentReport): string {
  const origin = report.source === "ai" ? "IA (`ai`)" : "modelo fixo (`template`)";
  const lines = [
    "# Alerta de incidente de segurança",
    "",
    `- **Gravidade:** ${SEVERITY_LABEL_PT[report.severity]} (\`${report.severity}\`)`,
    `- **Janela:** ${report.windowMinutes} minutos`,
    `- **Origem:** ${origin}`,
    "",
    "## O que houve",
    ...report.what.map((item) => `- ${item}`),
    "",
    "## Onde olhar",
    ...report.where.map((item) => `- ${item}`),
    "",
    "## O que fazer agora",
    ...report.now.map((item) => `- ${item}`),
  ];
  return lines.join("\n");
}

// --- Conferência estrita do texto reescrito pela IA ----------------------------------------------------------------

const SHELL_TOOL_RE =
  /\b(?:docker|grep|kubectl|curl|wget|ssh|scp|iptables|ufw|nft|systemctl|journalctl|cat|tail|head|awk|sed|psql|python|node|npm|rm|kill|chmod|chown|sudo|nc|nmap)\b/i;

const IPV4_TOKEN_RE = /\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/g;
const IPV6_TOKEN_RE =
  /(?:^|[\s(`"'])((?:(?:[0-9a-fA-F]{1,4}:){3,}[0-9a-fA-F:]+|(?=[0-9a-fA-F:]*::)[0-9a-fA-F:]{2,})(?:\/\d{1,3})?)(?=$|[\s).,;`"'\]])/g;

const COUNT_NOUN_AFTER_RE = /^\s*(?:eventos?|alertas?|pedidos?|requisi[çc][õo]es|tentativas?|redes?|ips?|ataques?|vezes|minutos?|erros?)\b/i;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripAllowedCommands(text: string): string {
  let out = text;
  for (const cmd of INCIDENT_ALLOWED_COMMANDS) {
    out = out.split(cmd).join(" ");
  }
  return out;
}

function stripAllowedNetworks(text: string, summary: IncidentSecuritySummary): string {
  let out = text;
  for (const entry of summary.top) {
    out = out.split(entry.ip).join(" ");
  }
  out = out.split(summary.from).join(" ").split(summary.to).join(" ");
  return out;
}

function checkNoInventedNetworks(lines: string[], summary: IncidentSecuritySummary): string | undefined {
  const allowed = new Set(summary.top.map((t) => t.ip));
  for (const line of lines) {
    const clean = line.split(summary.from).join(" ").split(summary.to).join(" ");
    for (const match of clean.match(IPV4_TOKEN_RE) ?? []) {
      if (!allowed.has(match)) return `invented or full IPv4 network "${match}".`;
    }
    for (const match of clean.matchAll(IPV6_TOKEN_RE)) {
      const candidate = match[1] ?? "";
      if (candidate && !allowed.has(candidate)) return `invented or full IPv6 network "${candidate}".`;
    }
    if (/https?:\/\//i.test(line)) return "must not introduce URLs.";
  }
  return undefined;
}

function checkNoInventedCommands(lines: string[]): string | undefined {
  for (const line of lines) {
    const withoutAllowed = stripAllowedCommands(line);
    if (SHELL_TOOL_RE.test(withoutAllowed)) return `invented shell command in "${line}".`;
    if (withoutAllowed.includes("|")) return `invented pipeline command in "${line}".`;
  }
  return undefined;
}

function allowedSummaryNumbers(summary: IncidentSecuritySummary, windowMinutes: number): Set<number> {
  const numbers = new Set<number>([
    windowMinutes,
    summary.ips,
    sum(Object.values(summary.events)),
    sum(Object.values(summary.alerts)),
    summary.events.bad_request + summary.events.rate_limited,
  ]);
  for (const count of Object.values(summary.events)) numbers.add(count);
  for (const count of Object.values(summary.alerts)) numbers.add(count);
  for (const top of summary.top) numbers.add(top.events);
  return numbers;
}

function allowedTechnicalLabels(template: IncidentSections): Set<number> {
  const templateText = [...template.what, ...template.where, ...template.now].join("\n");
  const candidates = [400, 404, 429, 500, 8080, 3000, 1];
  const allowed = new Set<number>();
  for (const code of candidates) {
    if (new RegExp(`(?<!\\d)${escapeRegex(String(code))}(?!\\d)`).test(templateText)) allowed.add(code);
  }
  return allowed;
}

/** As faixas "N-M" que o próprio modelo fixo escreve (a frase da força bruta traz "rajada 400-429"). */
function templateRanges(template: IncidentSections): string[] {
  const templateText = [...template.what, ...template.where, ...template.now].join("\n");
  return [...new Set(templateText.match(/(?<![\d-])\d+-\d+(?![\d-])/g) ?? [])];
}

function checkNumbers(lines: string[], summary: IncidentSecuritySummary, template: IncidentSections, windowMinutes: number): string | undefined {
  const summaryNums = allowedSummaryNumbers(summary, windowMinutes);
  const techNums = allowedTechnicalLabels(template);
  const ranges = templateRanges(template);

  for (const line of lines) {
    let scrubbed = stripAllowedNetworks(stripAllowedCommands(line), summary)
      .replace(/\bSECURITY_BLOCK\s*=\s*1\b/g, "SECURITY_BLOCK");
    // Só a faixa que o modelo fixo escreve é lida como dois números. Em qualquer outro lugar o hífen antes do dígito
    // é sinal de negativo e o número é recusado: a reescrita não ganha faixa nova, nem feita de números do resumo.
    for (const range of ranges) {
      scrubbed = scrubbed.replace(new RegExp(`(?<![\\d-])${escapeRegex(range)}(?![\\d-])`, "g"), range.replace("-", " "));
    }
    for (const match of scrubbed.matchAll(/-?\d+(?:[.,]\d+)?/g)) {
      const raw = match[0];
      const value = Number(raw.replace(",", "."));
      if (!Number.isFinite(value)) return `invalid number "${raw}".`;
      if (summaryNums.has(value)) continue;
      // Rótulos técnicos do modelo fixo (400/404/429/500, portas 8080/3000) só passam quando não usados como contagem.
      if (techNums.has(value)) {
        const after = scrubbed.slice((match.index ?? 0) + raw.length);
        if (!COUNT_NOUN_AFTER_RE.test(after)) continue;
      }
      return `number "${raw}" is not present in the security summary.`;
    }
  }
  return undefined;
}

/** Confere se as seções reescritas pela IA respeitam o resumo, sem inventar números, redes ou comandos. */
export function verifyIncidentRewrite(
  summary: IncidentSecuritySummary,
  template: IncidentSections,
  rewrite: IncidentSections,
): { ok: true; sections: IncidentSections } | { ok: false; reason: string } {
  const windowMinutes = summaryWindowMinutes(summary);
  const lines = [...rewrite.what, ...rewrite.where, ...rewrite.now];

  const netProblem = checkNoInventedNetworks(lines, summary);
  if (netProblem) return { ok: false, reason: netProblem };

  const cmdProblem = checkNoInventedCommands(lines);
  if (cmdProblem) return { ok: false, reason: cmdProblem };

  const numProblem = checkNumbers(lines, summary, template, windowMinutes);
  if (numProblem) return { ok: false, reason: numProblem };

  return {
    ok: true,
    sections: {
      what: [...rewrite.what],
      where: [...rewrite.where],
      now: [...rewrite.now],
    },
  };
}

// --- Serviço com cache de 5 min e reserva determinística ----------------------------------------------------------

interface CachedIncident {
  key: string;
  cachedAt: number;
  sections: IncidentSections;
}

export interface IncidentServiceOptions {
  monitor: SecurityMonitor;
  client?: IncidentIaClient;
  /** Relógio monotônico para o TTL do cache (ms). */
  clock?: () => number;
  /** Relógio de parede para `generatedAt` (ms). */
  now?: () => number;
  timeoutMs?: number;
  cacheTtlMs?: number;
}

export class IncidentService {
  private readonly logger = new Logger("Incident");
  private readonly monitor: SecurityMonitor;
  private readonly client: IncidentIaClient | undefined;
  private readonly clock: () => number;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private cached: CachedIncident | undefined;

  constructor(opts: IncidentServiceOptions) {
    this.monitor = opts.monitor;
    this.client = opts.client;
    this.clock = opts.clock ?? (() => performance.now());
    this.now = opts.now ?? Date.now;
    this.timeoutMs = opts.timeoutMs ?? INCIDENT_IA_TIMEOUT_MS;
    this.cacheTtlMs = opts.cacheTtlMs ?? INCIDENT_CACHE_TTL_MS;
  }

  async report(): Promise<IncidentReport> {
    const summary = this.monitor.summary();
    const base = buildIncidentTemplate(summary);
    const generatedAt = new Date(this.now()).toISOString();

    if (!this.client) {
      return { generatedAt, severity: base.severity, windowMinutes: base.windowMinutes, ...base.sections, source: "template" };
    }

    const key = cacheKeyFor(base.severity, base.windowMinutes, summary);
    const currentTick = this.clock();
    if (this.cached && this.cached.key === key && currentTick - this.cached.cachedAt < this.cacheTtlMs) {
      return { generatedAt, severity: base.severity, windowMinutes: base.windowMinutes, ...this.cached.sections, source: "ai" };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, this.timeoutMs));
    const request: IaIncidentRequest = {
      requestId: randomUUID(),
      severity: base.severity,
      windowMinutes: base.windowMinutes,
      summary,
      template: base.sections,
      deadlineMs: this.timeoutMs,
    };

    try {
      const response = await abortable(controller.signal, this.client.rewrite(request, controller.signal));
      if (response.status === "failed") {
        this.logger.warn(`incident ia failed: ${response.reason}`);
        return { generatedAt, severity: base.severity, windowMinutes: base.windowMinutes, ...base.sections, source: "template" };
      }
      const checked = verifyIncidentRewrite(summary, base.sections, response);
      if (!checked.ok) {
        this.logger.warn(`incident ia rejected: ${checked.reason}`);
        return { generatedAt, severity: base.severity, windowMinutes: base.windowMinutes, ...base.sections, source: "template" };
      }
      this.cached = { key, cachedAt: this.clock(), sections: checked.sections };
      return { generatedAt, severity: base.severity, windowMinutes: base.windowMinutes, ...checked.sections, source: "ai" };
    } catch (error) {
      this.logger.warn(`incident ia fallback: ${error instanceof Error ? error.message : "unknown error"}`);
      return { generatedAt, severity: base.severity, windowMinutes: base.windowMinutes, ...base.sections, source: "template" };
    } finally {
      clearTimeout(timer);
    }
  }
}

function cacheKeyFor(severity: IncidentSeverity, windowMinutes: number, summary: IncidentSecuritySummary): string {
  return JSON.stringify({
    severity,
    windowMinutes,
    events: summary.events,
    alerts: summary.alerts,
    ips: summary.ips,
    top: summary.top,
  });
}
