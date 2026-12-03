import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import type { ApiError } from "@app/contract";
import type { NextFunction, Request, Response } from "express";
import type { Observable } from "rxjs";
import { SECURITY_MONITOR, SecurityMonitor } from "./monitor";
import { suspiciousInBody, suspiciousInUrl } from "./patterns";
import type { SecurityEventType } from "./summary";

/**
 * ONDE OS EVENTOS NASCEM NO HTTP.
 * - securityMiddleware: antes de tudo, inclusive de caminho que não existe. Recusa IP bloqueado, olha a URL e, quando
 *   a resposta termina, transforma o status de erro (400, 404, 429, 500) em evento. É no fim da resposta, e não num
 *   filtro de exceção do Nest, porque caminho fora de /api (como /wp-login.php) recebe o 404 direto do Express, sem
 *   passar pelos filtros. A resposta não muda: continua no formato de sempre.
 * - SecurityInterceptor: nas rotas que existem, depois do corpo lido. Olha os textos do corpo.
 */

/** O IP de quem pede, como o Express o vê (respeita TRUST_PROXY). */
export const clientIp = (req: Request): string => req.ip ?? req.socket?.remoteAddress ?? "unknown";

/** Só o caminho, sem query e cortado: é o que entra no evento. */
export const pathOf = (url: string): string => (url.split("?")[0] ?? "").slice(0, 120);

/** A frase do 429 do IP bloqueado. Frase direta, sem número, como o 429 do limite. */
export const BLOCKED_TEXT = "Muitos pedidos estranhos deste endereço. Espere alguns minutos e tente de novo.";

/** Que evento cada status de erro gera. Os outros (como o 501 da voz) não são de segurança. */
const EVENT_OF: Partial<Record<number, SecurityEventType>> = {
  [HttpStatus.BAD_REQUEST]: "bad_request",
  [HttpStatus.NOT_FOUND]: "not_found",
  [HttpStatus.TOO_MANY_REQUESTS]: "rate_limited",
  [HttpStatus.INTERNAL_SERVER_ERROR]: "server_error",
};

export function securityMiddleware(monitor: SecurityMonitor) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = clientIp(req);
    const retryAfter = monitor.blockedFor(ip);
    if (retryAfter > 0) {
      const error: ApiError = { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: BLOCKED_TEXT, retryAfter };
      res.status(HttpStatus.TOO_MANY_REQUESTS).setHeader("Retry-After", String(retryAfter));
      res.json(error);
      return;
    }
    const url = req.originalUrl ?? req.url ?? "";
    const patterns = suspiciousInUrl(url);
    if (patterns.length > 0) monitor.record({ event: "suspicious", method: req.method, path: pathOf(url), patterns, where: "url" }, ip);
    res.on("finish", () => {
      const event = EVENT_OF[res.statusCode];
      if (event !== undefined) monitor.record({ event, method: req.method, path: pathOf(url), status: res.statusCode }, ip);
    });
    next();
  };
}

@Injectable()
export class SecurityInterceptor implements NestInterceptor {
  constructor(@Inject(SECURITY_MONITOR) private readonly monitor: SecurityMonitor) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === "http") {
      const req = context.switchToHttp().getRequest<Request>();
      const patterns = suspiciousInBody(req.body);
      if (patterns.length > 0) {
        this.monitor.record({ event: "suspicious", method: req.method, path: pathOf(req.originalUrl ?? req.url ?? ""), patterns, where: "body" }, clientIp(req));
      }
    }
    return next.handle();
  }
}
