import { truncateIp } from "./ip";
import { stdoutSink } from "./log";
import type { LogSink } from "./log";
import { summarizeSecurity } from "./summary";
import type { SecurityAlert, SecurityAlertType, SecurityEvent, SecurityEventType, SecuritySummary } from "./summary";

/**
 * EVENTOS DE SEGURANÇA. Cada 429, 400, 404, recusa por manipulação e padrão suspeito vira uma linha
 * `{"type":"security_event",...}` com o IP truncado. Por IP, uma janela deslizante em memória conta os eventos; passou
 * de um limiar, sai uma linha `{"type":"security_alert",...}`:
 *
 * - scan: SECURITY_SCAN_THRESHOLD respostas 404 na janela (padrão 20);
 * - brute_force: SECURITY_BRUTE_FORCE_THRESHOLD respostas 400 e 429 somadas na janela (padrão 20);
 * - injection: SECURITY_INJECTION_THRESHOLD pedidos com injeção de SQL ou path traversal na janela (padrão 5). Caminho
 *   de varredura sozinho (como /wp-login.php) fica registrado mas não conta aqui: o 404 dele já conta para scan.
 *
 * A janela é SECURITY_WINDOW_MS (padrão 60000). Depois do alerta, os eventos do mesmo tipo daquele IP continuam
 * contados, mas não saem um por linha até a janela passar: quem martela a API não enche o log.
 *
 * Com SECURITY_BLOCK=1, o IP que gerou alerta fica bloqueado por SECURITY_BLOCK_MS (padrão 600000, 10 minutos) e
 * recebe 429. Vem desligado: numa sala, a banca inteira pode sair pelo mesmo IP.
 *
 * Tudo em memória: reiniciar a API zera as contagens e os bloqueios.
 */

export const SECURITY_MONITOR = Symbol("SECURITY_MONITOR");

export interface SecurityConfig {
  windowMs: number;
  scanThreshold: number;
  bruteForceThreshold: number;
  injectionThreshold: number;
  block: boolean;
  blockMs: number;
}

export const SECURITY_DEFAULTS: SecurityConfig = {
  windowMs: 60_000,
  scanThreshold: 20,
  bruteForceThreshold: 20,
  injectionThreshold: 5,
  block: false,
  blockMs: 600_000,
};

/** Quantos eventos e alertas ficam guardados para o resumo. Passou disso, sai o mais antigo. */
export const SECURITY_MAX_RECORDS = 5000;

const positive = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/** A configuração que vem do ambiente. Vazio ou inválido: o padrão. */
export function securityConfigFrom(env: Record<string, string | undefined> = process.env): SecurityConfig {
  return {
    windowMs: positive(env.SECURITY_WINDOW_MS, SECURITY_DEFAULTS.windowMs),
    scanThreshold: positive(env.SECURITY_SCAN_THRESHOLD, SECURITY_DEFAULTS.scanThreshold),
    bruteForceThreshold: positive(env.SECURITY_BRUTE_FORCE_THRESHOLD, SECURITY_DEFAULTS.bruteForceThreshold),
    injectionThreshold: positive(env.SECURITY_INJECTION_THRESHOLD, SECURITY_DEFAULTS.injectionThreshold),
    block: /^(1|true|on|yes)$/i.test((env.SECURITY_BLOCK ?? "").trim()),
    blockMs: positive(env.SECURITY_BLOCK_MS, SECURITY_DEFAULTS.blockMs),
  };
}

/** Que tipo de alerta cada evento alimenta. */
const ALERT_OF: Partial<Record<SecurityEventType, SecurityAlertType>> = {
  not_found: "scan",
  bad_request: "brute_force",
  rate_limited: "brute_force",
  suspicious: "injection",
};

/** Que alerta o evento alimenta. Suspeito só de caminho de varredura não alimenta nenhum. */
function alertOf(event: Pick<SecurityEvent, "event" | "patterns">): SecurityAlertType | undefined {
  if (event.event === "suspicious" && !(event.patterns ?? []).some((p) => p !== "scan-path")) return undefined;
  return ALERT_OF[event.event];
}

/** O que quem registra informa; o monitor completa a hora e o IP truncado. */
export type SecurityEventInput = Omit<SecurityEvent, "at" | "ip">;

interface IpState {
  /** Hora e tipo dos eventos dentro da janela. */
  recent: { at: number; event: SecurityEventType; alert?: SecurityAlertType }[];
  /** Até quando cada tipo de alerta fica calado depois de disparar. */
  quietUntil: Partial<Record<SecurityAlertType, number>>;
  blockedUntil: number;
}

export class SecurityMonitor {
  private readonly byIp = new Map<string, IpState>();
  private readonly events: SecurityEvent[] = [];
  private readonly alerts: SecurityAlert[] = [];
  private lastSweep: number;

  constructor(
    readonly config: SecurityConfig = securityConfigFrom(),
    private readonly sink: LogSink = stdoutSink,
    private readonly now: () => number = Date.now,
  ) {
    this.lastSweep = now();
  }

  /** Registra um evento de `ip` (o IP inteiro: só a versão truncada sai daqui) e devolve o alerta, se disparou um. */
  record(input: SecurityEventInput, ip: string): SecurityAlert | undefined {
    const now = this.now();
    this.sweep(now);
    const event: SecurityEvent = { ...input, at: new Date(now).toISOString(), ip: truncateIp(ip) };
    keep(this.events, event);

    const state = this.state(ip);
    state.recent = state.recent.filter((hit) => hit.at > now - this.config.windowMs);
    const kind = alertOf(event);
    state.recent.push({ at: now, event: event.event, alert: kind });

    const quiet = kind !== undefined && (state.quietUntil[kind] ?? 0) > now;
    if (!quiet) this.sink({ type: "security_event", ...event });
    if (kind === undefined || quiet) return undefined;

    const threshold = this.threshold(kind);
    const counted = state.recent.filter((hit) => hit.alert === kind).length;
    if (counted < threshold) return undefined;

    state.quietUntil[kind] = now + this.config.windowMs;
    if (this.config.block) state.blockedUntil = now + this.config.blockMs;
    const counts: Partial<Record<SecurityEventType, number>> = {};
    for (const hit of state.recent) counts[hit.event] = (counts[hit.event] ?? 0) + 1;
    const alert: SecurityAlert = { alert: kind, at: event.at, ip: event.ip, counts, threshold, windowMs: this.config.windowMs, blocked: this.config.block };
    keep(this.alerts, alert);
    this.sink({ type: "security_alert", ...alert });
    return alert;
  }

  /** 0 se o IP pode seguir; senão, em quantos segundos o bloqueio acaba. Sempre 0 sem SECURITY_BLOCK. */
  blockedFor(ip: string): number {
    const until = this.byIp.get(ip)?.blockedUntil ?? 0;
    const left = until - this.now();
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }

  /** O resumo da última hora: o que o alerta de incidente lê. */
  summary(windowMs?: number): SecuritySummary {
    return summarizeSecurity(this.events, this.alerts, this.now(), windowMs);
  }

  /** Cópia do que está guardado, para teste e para quem for montar outro resumo. */
  snapshot(): { events: SecurityEvent[]; alerts: SecurityAlert[] } {
    return { events: this.events.map((e) => ({ ...e })), alerts: this.alerts.map((a) => ({ ...a, counts: { ...a.counts } })) };
  }

  private threshold(kind: SecurityAlertType): number {
    if (kind === "scan") return this.config.scanThreshold;
    if (kind === "brute_force") return this.config.bruteForceThreshold;
    return this.config.injectionThreshold;
  }

  private state(ip: string): IpState {
    let state = this.byIp.get(ip);
    if (!state) {
      state = { recent: [], quietUntil: {}, blockedUntil: 0 };
      this.byIp.set(ip, state);
    }
    return state;
  }

  /** Uma vez por janela, esquece os IPs sem evento recente, sem alerta calado e sem bloqueio. */
  private sweep(now: number): void {
    if (now - this.lastSweep < this.config.windowMs) return;
    this.lastSweep = now;
    for (const [ip, state] of this.byIp) {
      const stale = state.recent.every((hit) => hit.at <= now - this.config.windowMs);
      const quiet = Object.values(state.quietUntil).some((until) => until > now);
      if (stale && !quiet && state.blockedUntil <= now) this.byIp.delete(ip);
    }
  }
}

function keep<T>(list: T[], item: T): void {
  list.push(item);
  if (list.length > SECURITY_MAX_RECORDS) list.splice(0, list.length - SECURITY_MAX_RECORDS);
}
