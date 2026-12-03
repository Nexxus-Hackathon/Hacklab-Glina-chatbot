/**
 * TIPOS DOS EVENTOS DE SEGURANÇA e o resumo deles. O resumo é função pura: recebe os eventos e os alertas guardados e
 * a hora, e conta o que caiu na janela. É o que o alerta de incidente vai ler.
 */
import type { SuspiciousPattern } from "./patterns";

export type SecurityEventType =
  | "rate_limited" // 429 do limite por IP
  | "bad_request" // 400 de validação
  | "not_found" // 404, inclusive rota que não existe
  | "refused" // recusa por tentativa de manipulação (o motor de respostas)
  | "suspicious" // padrão de injeção, path traversal ou varredura na URL, no corpo ou na pergunta
  | "server_error"; // 500: não devia acontecer, e por isso entra no registro

export const SECURITY_EVENT_TYPES: readonly SecurityEventType[] = ["rate_limited", "bad_request", "not_found", "refused", "suspicious", "server_error"];

export type SecurityAlertType =
  | "scan" // muitos 404 de um IP
  | "brute_force" // muitos 400 e 429 de um IP
  | "injection"; // muitos pedidos com padrão suspeito de um IP

export const SECURITY_ALERT_TYPES: readonly SecurityAlertType[] = ["scan", "brute_force", "injection"];

/** Um evento, como sai no log (sem o `type: "security_event"` da linha). */
export interface SecurityEvent {
  event: SecurityEventType;
  /** ISO 8601 (UTC). */
  at: string;
  /** IP truncado (/24 ou /48). */
  ip: string;
  method?: string;
  /** Só o caminho, sem a query, cortado em 120 caracteres. */
  path?: string;
  status?: number;
  /** Na recusa: a categoria que o motor deu. */
  reason?: string;
  /** Em suspicious: o que foi achado e onde. */
  patterns?: SuspiciousPattern[];
  where?: "url" | "body";
}

/** Um alerta, como sai no log (sem o `type: "security_alert"` da linha). */
export interface SecurityAlert {
  alert: SecurityAlertType;
  at: string;
  ip: string;
  /** Eventos do IP dentro da janela, por tipo. */
  counts: Partial<Record<SecurityEventType, number>>;
  threshold: number;
  windowMs: number;
  /** Se o IP ficou bloqueado (só com SECURITY_BLOCK=1). */
  blocked: boolean;
}

export interface SecuritySummary {
  /** Início e fim da janela, ISO 8601. */
  from: string;
  to: string;
  events: Record<SecurityEventType, number>;
  alerts: Record<SecurityAlertType, number>;
  /** Quantas redes (IP truncado) diferentes aparecem nos eventos. */
  ips: number;
  /** As redes com mais eventos, até 5, da maior para a menor. */
  top: { ip: string; events: number }[];
}

export const SUMMARY_WINDOW_MS = 60 * 60 * 1000;

const zeros = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

/** O resumo da última hora (ou da janela dada): eventos e alertas por tipo, e as redes que mais aparecem. */
export function summarizeSecurity(events: readonly SecurityEvent[], alerts: readonly SecurityAlert[], now: number, windowMs = SUMMARY_WINDOW_MS): SecuritySummary {
  const from = now - windowMs;
  const inside = (at: string): boolean => {
    const time = Date.parse(at);
    return time > from && time <= now;
  };
  const summary: SecuritySummary = {
    from: new Date(from).toISOString(),
    to: new Date(now).toISOString(),
    events: zeros(SECURITY_EVENT_TYPES),
    alerts: zeros(SECURITY_ALERT_TYPES),
    ips: 0,
    top: [],
  };
  const perIp = new Map<string, number>();
  for (const event of events) {
    if (!inside(event.at)) continue;
    summary.events[event.event] += 1;
    perIp.set(event.ip, (perIp.get(event.ip) ?? 0) + 1);
  }
  for (const alert of alerts) if (inside(alert.at)) summary.alerts[alert.alert] += 1;
  summary.ips = perIp.size;
  summary.top = [...perIp]
    .map(([ip, count]) => ({ ip, events: count }))
    .sort((a, b) => b.events - a.events || a.ip.localeCompare(b.ip))
    .slice(0, 5);
  return summary;
}
