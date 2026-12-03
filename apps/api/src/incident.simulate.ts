import "reflect-metadata";
import type { AddressInfo } from "node:net";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { IncidentReport } from "@app/contract";
import { AppModule, configureApp } from "./app.module";
import { formatIncidentMarkdown } from "./security/incident";

/**
 * SIMULAÇÃO DE INCIDENTE EM MEMÓRIA (`npm run incidente:simular -w @app/api`).
 *
 * Sobe a API real em memória, dispara por HTTP uma varredura (`/.env`, `/wp-login.php`...), uma rajada de 400 e
 * 429 e tentativas de SQL injection, consulta `GET /api/security/incident` e imprime o alerta em Markdown
 * determinístico (sem data variável) para conferência e documentação.
 */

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

export async function simulateIncident(): Promise<{ report: IncidentReport; markdown: string }> {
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

    const response = await fetch(`${base}/api/security/incident`, {
      headers: { "x-incident-token": "simular-incidente" },
    });
    if (!response.ok) {
      throw new Error(`GET /api/security/incident falhou com HTTP ${response.status}`);
    }
    const report = (await response.json()) as IncidentReport;
    return { report, markdown: formatIncidentMarkdown(report) };
  } finally {
    process.stdout.write = originalWrite;
    if (app) await app.close();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  }
}

if (require.main === module) {
  void simulateIncident().then(({ markdown }) => {
    console.log(markdown);
  });
}
