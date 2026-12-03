import { createHash, timingSafeEqual } from "node:crypto";
import {
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Inject,
  Ip,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import type { ApiError, IncidentReport } from "@app/contract";
import { TOO_MANY_REQUESTS_TEXT } from "./controllers";
import { ASK_WINDOW_MS, RateLimiter } from "./rate-limit";
import { INCIDENT_SERVICE, IncidentService } from "./security/incident";
import { SecurityMonitor } from "./security/monitor";

/**
 * ALERTA DE INCIDENTE (GET /api/security/incident).
 *
 * Protegida por `INCIDENT_TOKEN` no cabeçalho `x-incident-token`: sem a variável configurada a rota responde 404
 * (desligada); token ausente ou errado responde 401 no formato de erro do contrato. Tem limite por IP como as
 * outras rotas para evitar força bruta no token.
 */

export const INCIDENT_LIMITER = Symbol("INCIDENT_LIMITER");
export const INCIDENT_RATE_DEFAULT = 20;

/** Limite de pedidos por minuto de cada IP em GET /api/security/incident. */
export function incidentLimitFrom(env: Record<string, string | undefined> = process.env): number {
  const parsed = Number.parseInt(env.INCIDENT_RATE_LIMIT ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : INCIDENT_RATE_DEFAULT;
}

function tokensEqual(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

@Controller("security/incident")
export class IncidentController {
  constructor(
    @Optional() @Inject(INCIDENT_SERVICE) private readonly service: IncidentService = new IncidentService({ monitor: new SecurityMonitor() }),
    @Optional() @Inject(INCIDENT_LIMITER) private readonly limiter: RateLimiter = new RateLimiter(incidentLimitFrom(), ASK_WINDOW_MS),
  ) {}

  @Get()
  async getIncident(
    @Headers("x-incident-token") token?: string | string[],
    @Ip() ip = "unknown",
  ): Promise<IncidentReport> {
    const expected = process.env.INCIDENT_TOKEN?.trim();
    if (!expected) throw new NotFoundException();

    const retryAfter = this.limiter.take(ip);
    if (retryAfter > 0) {
      const error: ApiError = { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: TOO_MANY_REQUESTS_TEXT, retryAfter };
      throw new HttpException(error, HttpStatus.TOO_MANY_REQUESTS);
    }

    const provided = typeof token === "string" ? token : "";
    if (!provided || !tokensEqual(provided, expected)) {
      throw new UnauthorizedException("Invalid incident token.");
    }

    return this.service.report();
  }
}
