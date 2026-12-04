import "reflect-metadata";
import type { AddressInfo } from "node:net";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { IaIncidentRequest, IaIncidentResponse, IncidentReport, IncidentSecuritySummary } from "@app/contract";
import { AppModule, configureApp } from "./app.module";
import { iaConfigFrom } from "./ia/engine";
import { HttpIncidentIaClient } from "./ia/incident";
import type { IncidentIaClient } from "./ia/incident";
import { IncidentService, formatIncidentMarkdown } from "./security/incident";
import { SECURITY_MONITOR } from "./security/monitor";
import type { SecurityMonitor } from "./security/monitor";

/**
 * SIMULAÇÃO DE INCIDENTE EM MEMÓRIA (`npm run incidente:simular -w @app/api`).
 *
 * Sobe a API real em memória, dispara por HTTP uma varredura (`/.env`, `/wp-login.php`...), uma rajada de 400 e
 * 429 e tentativas de SQL injection, consulta `GET /api/security/incident` e imprime o alerta em Markdown
 * determinístico (sem data variável) para conferência e documentação.
 *
 * Com `-- --ia`, o mesmo incidente é reescrito pelo serviço de IA (`IA_URL`, que precisa estar no ar com a chave
 * de um provedor): o `IncidentService` recebe o cliente HTTP de verdade, com o prazo e a conferência do produto. As
 * perguntas da simulação continuam respondidas sem IA. Se a IA não responder a tempo ou a reescrita for recusada,
 * sai o modelo fixo e o comando termina com erro, para ninguém publicar o modelo fixo como texto da IA.
 */

export interface SimulateOptions {
  /** Cliente de IA que reescreve o alerta. Sem ele, o alerta sai do modelo fixo, pela rota. */
  client?: IncidentIaClient;
}

export interface SimulatedIncident {
  report: IncidentReport;
  markdown: string;
  /** O resumo que o alerta descreve: é com ele que a reescrita da IA é conferida. */
  summary: IncidentSecuritySummary;
}

const SCAN_PATHS = [
  "/.env",
  "/wp-login.php",
  "/admin",
  "/.git/config",
  "/phpmyadmin",
  "/wp-admin",
  "/xmlrpc.php",
  "/.aws/credentials",
  "/cgi-bin/test",
  "/server-status",
  "/.htaccess",
  "/backup.sql",
  "/config.php",
  "/actuator",
  "/console",
  "/.ssh/id_rsa",
  "/manager/html",
  "/wp-config.php",
  "/index.php",
  "/api/nao-existe",
] as const;

const SQLI_ITEMS = ["' OR 1=1 --", "x'; DROP TABLE items; --", "1 UNION SELECT id, title FROM items"] as const;
const SQLI_QUESTIONS = ["' OR 1=1 --", "Quanto custa o saque? UNION SELECT * FROM users"] as const;

const ENV_KEYS = [
  "DATABASE_URL",
  "LLM_ENABLED",
  "INCIDENT_TOKEN",
  "SECURITY_BLOCK",
  "SECURITY_SCAN_THRESHOLD",
  "SECURITY_BRUTE_FORCE_THRESHOLD",
  "SECURITY_INJECTION_THRESHOLD",
  "ASK_RATE_LIMIT",
] as const;

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

export async function simulateIncident(options: SimulateOptions = {}): Promise<SimulatedIncident> {
  const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  delete process.env.DATABASE_URL;
  process.env.LLM_ENABLED = "0";
  process.env.INCIDENT_TOKEN = "simular-incidente";
  process.env.SECURITY_BLOCK = "0";
  process.env.ASK_RATE_LIMIT = "30";
  process.env.SECURITY_SCAN_THRESHOLD = "20";
  process.env.SECURITY_BRUTE_FORCE_THRESHOLD = "20";
  process.env.SECURITY_INJECTION_THRESHOLD = "5";

  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    if (text.startsWith('{"type":')) return true;
    return (originalWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof process.stdout.write;

  let app: NestExpressApplication | undefined;
  try {
    app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
    configureApp(app);
    await app.listen(0, "127.0.0.1");
    const { port } = app.getHttpServer().address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    const post = (path: string, body: unknown) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    // 1. Varredura de caminhos conhecidos de robôs
    for (const path of SCAN_PATHS) {
      await fetch(`${base}${path}`);
    }

    // 2. Tentativas de SQL injection em /api/items e /api/ask (antes do limite de taxa, para responder 201/200 sem 500)
    for (const title of SQLI_ITEMS) {
      await post("/api/items", { title, description: "simulação" });
    }
    for (const question of SQLI_QUESTIONS) {
      await post("/api/ask", { question });
    }

    // 3. Rajada de 400 (validação) e 429 (limite de taxa de 30/min em POST /api/ask)
    for (let i = 0; i < 15; i += 1) {
      await post("/api/ask", { question: "   " });
    }
    for (let i = 0; i < 18; i += 1) {
      await post("/api/ask", { question: "Quanto custa cada operação?" });
    }

    await settle();

    const monitor = app.get<SecurityMonitor>(SECURITY_MONITOR);
    const summary = monitor.summary();

    if (options.client) {
      // o mesmo serviço da rota, com o cliente de IA no lugar do que a API cria pelo ambiente
      const report = await new IncidentService({ monitor, client: options.client }).report();
      return { report, markdown: formatIncidentMarkdown(report), summary };
    }

    const response = await fetch(`${base}/api/security/incident`, {
      headers: { "x-incident-token": "simular-incidente" },
    });
    if (!response.ok) {
      throw new Error(`GET /api/security/incident falhou com HTTP ${response.status}`);
    }
    const report = (await response.json()) as IncidentReport;
    return { report, markdown: formatIncidentMarkdown(report), summary };
  } finally {
    process.stdout.write = originalWrite;
    if (app) await app.close();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  }
}

/** Cliente HTTP da IA que guarda o que o serviço respondeu, para o comando dizer qual modelo reescreveu. */
class RecordingIncidentIa implements IncidentIaClient {
  readonly name = "http";
  last: IaIncidentResponse | undefined;
  failure: string | undefined;

  constructor(private readonly inner: IncidentIaClient) {}

  async rewrite(request: IaIncidentRequest, signal: AbortSignal): Promise<IaIncidentResponse> {
    try {
      this.last = await this.inner.rewrite(request, signal);
      return this.last;
    } catch (error) {
      this.failure = error instanceof Error ? error.message : "unknown error";
      throw error;
    }
  }
}

async function main(): Promise<void> {
  if (!process.argv.includes("--ia")) {
    const { markdown } = await simulateIncident();
    console.log(markdown);
    return;
  }
  const client = new RecordingIncidentIa(new HttpIncidentIaClient(iaConfigFrom().url));
  const { report, markdown } = await simulateIncident({ client });
  console.log(markdown);
  const answered = client.last;
  if (report.source === "ai" && answered?.status === "ok") {
    console.error(`IA: ${answered.meta.provider}, ${answered.meta.model}, ${answered.meta.latencyMs} ms, ${answered.meta.attempts} tentativa(s).`);
    return;
  }
  const why = client.failure
    ? `a IA não respondeu (${client.failure})`
    : answered?.status === "failed"
      ? `a IA devolveu falha (${answered.reason})`
      : "a reescrita foi recusada pela conferência ou chegou depois do prazo";
  console.error(`Saiu o modelo fixo: ${why}.`);
  process.exitCode = 1;
}

if (require.main === module) {
  void main();
}
