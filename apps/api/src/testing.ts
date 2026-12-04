import { AskController } from "./controllers";
import { AskEngine } from "./ia/engine";
import type { ComplianceInsights } from "./insights";
import type { RateLimiter } from "./rate-limit";
import type { LogSink } from "./security/log";
import type { SecurityMonitor } from "./security/monitor";
import type { SupportDesk } from "./support";
import type { SpokenAnswers } from "./voice";

/**
 * PEÇAS DOS TESTES. Teste que cria o AskController passa por aqui, com o motor só de regras: assim nenhum teste herda
 * LLM_ENABLED ou IA_URL do ambiente de quem roda. Teste da IA passa o próprio motor, com a IA de mentira.
 */

/** O motor do /ask sem IA. */
export function rulesOnly(): AskEngine {
  return new AskEngine();
}

export interface ControllerParts {
  limiter?: RateLimiter;
  desk?: SupportDesk;
  monitor?: SecurityMonitor;
  log?: LogSink;
  engine?: AskEngine;
  insights?: ComplianceInsights;
  spoken?: SpokenAnswers;
}

/** O AskController com as peças dadas; sem `engine`, só o motor de regras. */
export function askController(parts: ControllerParts = {}): AskController {
  return new AskController(parts.limiter, parts.desk, parts.monitor, parts.log, parts.engine ?? rulesOnly(), parts.insights, parts.spoken);
}
