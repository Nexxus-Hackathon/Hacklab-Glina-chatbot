import { Catch, HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { ArgumentsHost, CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import { BaseExceptionFilter, HttpAdapterHost } from "@nestjs/core";
import type { ApiError } from "@app/contract";
import type { NextFunction, Request, Response } from "express";
import type { Observable } from "rxjs";
import { SECURITY_MONITOR, SecurityMonitor } from "./monitor";
import { suspiciousInBody, suspiciousInUrl } from "./patterns";
import type { SecurityEventType } from "./summary";

/**
 * ONDE OS EVENTOS NASCEM NO HTTP.
 * - securityMiddleware: antes de tudo, inclusive de rota que não existe. Recusa IP bloqueado e olha a URL.
 * - SecurityInterceptor: nas rotas que existem, depois do corpo lido. Olha os textos do corpo.
 * - SecurityExceptionFilter: toda resposta de erro (400, 404, 429, 500) vira evento, e segue para o filtro padrão do
 *   Nest, que responde no formato de sempre.
 */

/** O IP de quem pede, como o Express o vê (respeita TRUST_PROXY). */
export const clientIp = (req: Request): string => req.ip ?? req.socket?.remoteAddress ?? "unknown";

/** Só o caminho, sem query e cortado: é o que entra no evento. */
export const pathOf = (url: string): string => (url.split("?")[0] ?? "").slice(0, 120);

/** A frase do 429 do IP bloqueado. Frase direta, sem número, como o 429 do limite. */
export const BLOCKED_TEXT = "Muitos pedidos estranhos deste endereço. Espere alguns minutos e tente de novo.";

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

/** Que evento cada status de erro gera. Os outros (como o 501 da voz) não são de segurança. */
const EVENT_OF: Partial<Record<number, SecurityEventType>> = {
  [HttpStatus.BAD_REQUEST]: "bad_request",
  [HttpStatus.NOT_FOUND]: "not_found",
  [HttpStatus.TOO_MANY_REQUESTS]: "rate_limited",
  [HttpStatus.INTERNAL_SERVER_ERROR]: "server_error",
};

@Catch()
export class SecurityExceptionFilter extends BaseExceptionFilter {
  constructor(
    @Inject(SECURITY_MONITOR) private readonly monitor: SecurityMonitor,
    @Inject(HttpAdapterHost) adapterHost: HttpAdapterHost,
  ) {
    super(adapterHost.httpAdapter);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() === "http") {
      const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
      const event = EVENT_OF[status];
      if (event !== undefined) {
        const req = host.switchToHttp().getRequest<Request>();
        this.monitor.record({ event, method: req.method, path: pathOf(req.originalUrl ?? req.url ?? ""), status }, clientIp(req));
      }
    }
    super.catch(exception, host);
  }
}
