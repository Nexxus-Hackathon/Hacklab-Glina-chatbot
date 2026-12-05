import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, test } from "node:test";
import { HttpException, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { parseIaIncidentRequest, parseIaIncidentResponse } from "@app/contract";
import type { IaIncidentRequest, IaIncidentResponse, IncidentReport } from "@app/contract";
import { AppModule, configureApp } from "./app.module";
import { IaError } from "./ia/client";
import { HttpIncidentIaClient, incidentIaClientFromEnv } from "./ia/incident";
import type { IncidentIaClient } from "./ia/incident";
import { IncidentController, incidentLimitFrom } from "./incident.controller";
import { simulateIncident } from "./incident.simulate";
import { RateLimiter } from "./rate-limit";
import {
  INCIDENT_CACHE_TTL_MS,
  IncidentService,
  buildIncidentTemplate,
  formatIncidentMarkdown,
  verifyIncidentRewrite,
} from "./security/incident";
import { SECURITY_DEFAULTS, SecurityMonitor } from "./security/monitor";

function loadFixture(name: string): unknown {
  const file = path.resolve(__dirname, "../../../packages/contract/src/fixtures/ia", name);
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

class FakeIncidentIa implements IncidentIaClient {
  readonly name = "fake";
  readonly calls: IaIncidentRequest[] = [];

  constructor(private readonly handler: (req: IaIncidentRequest, signal: AbortSignal) => Promise<IaIncidentResponse> | IaIncidentResponse) {}

  async rewrite(request: IaIncidentRequest, signal: AbortSignal): Promise<IaIncidentResponse> {
    this.calls.push(request);
    return this.handler(request, signal);
  }
}

const okMeta = { provider: "fake", model: "fake-model", latencyMs: 120, attempts: 1, tried: [{ name: "fake", status: "ok" }] };

function monitorWith(clock = { now: Date.parse("2026-12-03T12:00:00.000Z") }) {
  const lines: Record<string, unknown>[] = [];
  const monitor = new SecurityMonitor(
    { ...SECURITY_DEFAULTS, scanThreshold: 5, bruteForceThreshold: 5, injectionThreshold: 3 },
    (line) => lines.push(line),
    () => clock.now,
  );
  return { monitor, lines, clock };
}

const savedIncidentToken = process.env.INCIDENT_TOKEN;
const savedLlmEnabled = process.env.LLM_ENABLED;

afterEach(() => {
  if (savedIncidentToken === undefined) delete process.env.INCIDENT_TOKEN;
  else process.env.INCIDENT_TOKEN = savedIncidentToken;
  if (savedLlmEnabled === undefined) delete process.env.LLM_ENABLED;
  else process.env.LLM_ENABLED = savedLlmEnabled;
});

// --- Contrato interno de incidente ---------------------------------------------------------------------------------

test("contrato de incidente: exemplos de fixtures/ia passam no validador estrito", () => {
  const req = loadFixture("incident-request.json");
  const ok = loadFixture("incident-response-ok.json");
  const failed = loadFixture("incident-response-failed.json");

  assert.equal(parseIaIncidentRequest(req).ok, true);
  assert.equal(parseIaIncidentResponse(ok).ok, true);
  assert.equal(parseIaIncidentResponse(failed).ok, true);

  // A resposta do exemplo também passa pela conferência de segurança da API
  const parsedReq = parseIaIncidentRequest(req);
  const parsedOk = parseIaIncidentResponse(ok);
  assert.ok(parsedReq.ok && parsedOk.ok && parsedOk.value.status === "ok");
  const checked = verifyIncidentRewrite(parsedReq.value.summary, parsedReq.value.template, parsedOk.value);
  assert.equal(checked.ok, true);
});

test("contrato de incidente: pedido e resposta fora do contrato são recusados sem exceção", () => {
  const baseReq = loadFixture("incident-request.json") as Record<string, unknown>;
  const baseOk = loadFixture("incident-response-ok.json") as Record<string, unknown>;

  const badRequests: unknown[] = [
    null,
    "texto",
    { ...baseReq, extra: 1 },
    { ...baseReq, severity: "critical" },
    { ...baseReq, windowMinutes: 0 },
    {
      ...baseReq,
      summary: {
        ...(baseReq.summary as Record<string, unknown>),
        top: [{ ip: "198.51.100.9", events: 5 }], // IP completo proibido no contrato
      },
    },
    {
      ...baseReq,
      template: { ...(baseReq.template as Record<string, unknown>), what: [] },
    },
  ];
  for (const item of badRequests) assert.equal(parseIaIncidentRequest(item).ok, false);

  const badResponses: unknown[] = [
    undefined,
    null,
    {},
    { status: "ok" },
    { status: "failed" },
    { status: "failed", reason: "other" },
    { ...baseOk, extra: 1 },
    { ...baseOk, what: [] },
    { ...baseOk, where: ["x".repeat(401)] },
    { ...baseOk, meta: { ...(baseOk.meta as Record<string, unknown>), attempts: 0 } },
  ];
  for (const item of badResponses) {
    const parsed = parseIaIncidentResponse(item);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) assert.equal(typeof parsed.error, "string");
  }
});

// --- Modelo fixo por cenário ---------------------------------------------------------------------------------------

test("alerta vazio: sem eventos nem alertas devolve gravidade none e contagens zeradas", async () => {
  const { monitor } = monitorWith();
  const report = await new IncidentService({ monitor, now: () => Date.parse("2026-12-03T12:00:00.000Z") }).report();

  assert.equal(report.severity, "none");
  assert.equal(report.windowMinutes, 60);
  assert.equal(report.source, "template");
  assert.equal(report.generatedAt, "2026-12-03T12:00:00.000Z");
  assert.match(report.what.join("\n"), /Nenhum evento ou alerta/);
  assert.match(report.where.join("\n"), /docker compose logs/);
  assert.match(report.now.join("\n"), /Nenhuma ação imediata/);
});

test("varredura: muitos 404 e alerta scan apontam firewall/portas 8080 e 3000 e comando grep", async () => {
  const { monitor } = monitorWith();
  for (const pathItem of ["/.env", "/wp-login.php", "/admin", "/.git/config", "/phpmyadmin"]) {
    monitor.record({ event: "suspicious", path: pathItem, patterns: ["scan-path"], where: "url" }, "198.51.100.42");
    monitor.record({ event: "not_found", path: pathItem, status: 404 }, "198.51.100.42");
  }

  const report = await new IncidentService({ monitor }).report();
  const fullText = [...report.what, ...report.where, ...report.now].join("\n");

  assert.equal(report.severity, "medium");
  assert.equal(report.source, "template");
  assert.match(fullText, /1 de varredura \(scan\)/);
  assert.match(fullText, /5 not_found \(404\)/);
  assert.match(fullText, /198\.51\.100\.0\/24 \(10\)/);
  assert.equal(fullText.includes("198.51.100.42"), false, "nunca vaza IP completo");
  assert.match(report.where.join("\n"), /docker compose logs api \| grep security_alert/);
  assert.match(report.now.join("\n"), /firewall/i);
  assert.match(report.now.join("\n"), /8080.*3000/);
});

test("força bruta: 400 e 429 somados com alerta brute_force recomendam SECURITY_BLOCK com TRUST_PROXY", async () => {
  const { monitor } = monitorWith();
  for (let i = 0; i < 3; i += 1) monitor.record({ event: "bad_request", path: "/api/ask", status: 400 }, "203.0.113.88");
  for (let i = 0; i < 2; i += 1) monitor.record({ event: "rate_limited", path: "/api/ask", status: 429 }, "203.0.113.88");

  const report = await new IncidentService({ monitor }).report();
  const fullText = [...report.what, ...report.where, ...report.now].join("\n");

  assert.equal(report.severity, "medium");
  assert.match(fullText, /1 de força bruta \(brute_force\)/);
  assert.match(fullText, /3 bad_request \(400\)/);
  assert.match(fullText, /2 rate_limited \(429\)/);
  assert.equal(fullText.includes("203.0.113.88"), false);
  assert.match(report.now.join("\n"), /SECURITY_BLOCK=1/);
  assert.match(report.now.join("\n"), /TRUST_PROXY/);
});

test("injeção: SQL injection e alerta injection sobem gravidade para high e conferem consultas parametrizadas e ausência de 500", async () => {
  const { monitor } = monitorWith();
  for (let i = 0; i < 3; i += 1) {
    monitor.record({ event: "suspicious", path: "/api/items", patterns: ["sql-injection"], where: "body" }, "192.0.2.77");
  }

  const report = await new IncidentService({ monitor }).report();
  const fullText = [...report.what, ...report.where, ...report.now].join("\n");

  assert.equal(report.severity, "high");
  assert.match(fullText, /1 de injeção \(injection\)/);
  assert.match(fullText, /3 suspicious/);
  assert.match(fullText, /0 server_error \(500\)/);
  assert.equal(fullText.includes("192.0.2.77"), false);
  assert.match(report.now.join("\n"), /parametrizadas/);
  assert.match(report.now.join("\n"), /500/);
});

test("erro 500: server_error eleva gravidade para high e aponta log de erro", async () => {
  const { monitor } = monitorWith();
  monitor.record({ event: "server_error", path: "/api/ask", status: 500 }, "192.0.2.15");

  const report = await new IncidentService({ monitor }).report();
  assert.equal(report.severity, "high");
  assert.match(report.where.join("\n"), /server_error\|Error\|Exception/);
  assert.match(report.now.join("\n"), /Erro 500/);
});

test("misto: varredura, força bruta, injeção e recusas de múltiplas redes dão gravidade high sem IP completo nem pergunta", async () => {
  const { monitor } = monitorWith();
  for (let i = 0; i < 5; i += 1) monitor.record({ event: "not_found", path: "/.env", status: 404 }, "198.51.100.9");
  for (let i = 0; i < 5; i += 1) monitor.record({ event: "rate_limited", path: "/api/ask", status: 429 }, "203.0.113.14");
  for (let i = 0; i < 3; i += 1) monitor.record({ event: "suspicious", path: "/api/ask", patterns: ["sql-injection"], where: "body" }, "2001:db8:85a3:8d3::1");
  monitor.record({ event: "refused", path: "/api/ask", reason: "override" }, "2001:db8:85a3:8d3::1");

  const report = await new IncidentService({ monitor }).report();
  const fullText = [...report.what, ...report.where, ...report.now].join("\n");

  assert.equal(report.severity, "high");
  assert.match(fullText, /3 redes distintas/);
  assert.match(fullText, /198\.51\.100\.0\/24 \(5\)/);
  assert.match(fullText, /203\.0\.113\.0\/24 \(5\)/);
  assert.match(fullText, /2001:db8:85a3::\/48 \(4\)/);
  assert.match(fullText, /1 refused \(recusas\)/);
  for (const rawIp of ["198.51.100.9", "203.0.113.14", "2001:db8:85a3:8d3::1"]) {
    assert.equal(fullText.includes(rawIp), false, rawIp);
  }
});

// --- Gancho da IA, verificação, cache e reserva --------------------------------------------------------------------

test("IA reescreve o alerta: devolve source ai mantendo gravidade e janela sem enviar logs crus", async () => {
  const { monitor } = monitorWith();
  for (let i = 0; i < 5; i += 1) monitor.record({ event: "not_found", path: "/.env", status: 404 }, "198.51.100.9");

  const client = new FakeIncidentIa((req) => ({
    status: "ok",
    what: ["Nos últimos 60 minutos houve 5 eventos not_found (404) e 1 alerta scan na rede 198.51.100.0/24 (5)."],
    where: ["Conferir alertas com docker compose logs api | grep security_alert nos campos alert e ip."],
    now: ["Checar o firewall e manter as portas 8080 e 3000 fechadas."],
    meta: okMeta,
  }));

  const report = await new IncidentService({ monitor, client }).report();
  assert.equal(report.source, "ai");
  assert.equal(report.severity, "medium");
  assert.equal(report.windowMinutes, 60);
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0]?.deadlineMs, 10_000);
  assert.equal(JSON.stringify(client.calls[0]).includes("198.51.100.9"), false);
  assert.equal(JSON.stringify(client.calls[0]).includes("/.env"), false, "nunca envia logs crus nem caminhos");
});

test("IA que inventa número -> modelo fixo: número fora do resumo ou 500 usado como contagem cai no modelo fixo", async () => {
  const { monitor } = monitorWith();
  for (let i = 0; i < 5; i += 1) monitor.record({ event: "not_found", path: "/.env", status: 404 }, "198.51.100.9");
  const expected = buildIncidentTemplate(monitor.summary());

  for (const inventedLine of [
    "Foram registrados 99 eventos de varredura nos últimos 60 minutos.",
    "Houve 500 ataques na API nos últimos 60 minutos.",
  ]) {
    const client = new FakeIncidentIa(() => ({
      status: "ok",
      what: [inventedLine],
      where: expected.sections.where,
      now: expected.sections.now,
      meta: okMeta,
    }));
    const report = await new IncidentService({ monitor, client }).report();
    assert.equal(report.source, "template", inventedLine);
    assert.deepEqual(report.what, expected.sections.what);
  }
});

test("IA que inventa rede ou comando -> modelo fixo: IP novo, IP completo ou comando fora da lista são recusados", async () => {
  const { monitor } = monitorWith();
  for (let i = 0; i < 5; i += 1) monitor.record({ event: "not_found", path: "/.env", status: 404 }, "198.51.100.9");
  const expected = buildIncidentTemplate(monitor.summary());

  const badRewrites: { label: string; patch: Partial<Record<"what" | "where" | "now", string[]>> }[] = [
    { label: "rede inventada", patch: { what: ["Origem principal em 10.0.0.0/24."] } },
    { label: "IP completo", patch: { what: ["Origem principal em 198.51.100.9."] } },
    { label: "IPv6 inventado", patch: { what: ["Origem em 2001:db8:9999::/48."] } },
    { label: "comando inventado kubectl", patch: { where: ["Rodar kubectl get pods para verificar."] } },
    { label: "comando inventado docker exec", patch: { where: ["Executar docker exec -it api sh."] } },
    { label: "URL inventada", patch: { now: ["Abrir http://painel-externo.local para checar."] } },
  ];

  for (const { label, patch } of badRewrites) {
    const client = new FakeIncidentIa(() => ({
      status: "ok",
      what: patch.what ?? expected.sections.what,
      where: patch.where ?? expected.sections.where,
      now: patch.now ?? expected.sections.now,
      meta: okMeta,
    }));
    const report = await new IncidentService({ monitor, client }).report();
    assert.equal(report.source, "template", label);
  }
});

test("IA fora do ar -> modelo fixo: erro de rede, status failed e prazo estourado caem no modelo fixo", async () => {
  const { monitor } = monitorWith();
  monitor.record({ event: "not_found", path: "/.env", status: 404 }, "198.51.100.9");

  const down = new FakeIncidentIa(() => {
    throw new IaError("unavailable", "ECONNREFUSED");
  });
  assert.equal((await new IncidentService({ monitor, client: down }).report()).source, "template");

  const failed = new FakeIncidentIa(() => ({ status: "failed", reason: "all_providers_failed" }));
  assert.equal((await new IncidentService({ monitor, client: failed }).report()).source, "template");

  const slow = new FakeIncidentIa(() => new Promise((resolve) => setTimeout(() => resolve({ status: "failed", reason: "timeout" }), 200)));
  assert.equal((await new IncidentService({ monitor, client: slow, timeoutMs: 25 }).report()).source, "template");
});

test("cache de 5 min: segunda chamada com o mesmo resumo usa cache; após 5 min ou evento novo chama a IA de novo", async () => {
  const wall = { now: Date.parse("2026-12-03T12:00:00.000Z") };
  const mono = { now: 1_000 };
  const { monitor } = monitorWith(wall);
  monitor.record({ event: "not_found", path: "/.env", status: 404 }, "198.51.100.9");

  const client = new FakeIncidentIa((req) => ({
    status: "ok",
    what: req.template.what,
    where: req.template.where,
    now: req.template.now,
    meta: okMeta,
  }));

  const service = new IncidentService({ monitor, client, clock: () => mono.now, now: () => wall.now });
  const first = await service.report();
  assert.equal(first.source, "ai");
  assert.equal(client.calls.length, 1);

  // 10 segundos depois: from/to do resumo deslizaram, mas as contagens não mudaram -> acerta o cache
  wall.now += 10_000;
  mono.now += 10_000;
  const cached = await service.report();
  assert.equal(cached.source, "ai");
  assert.equal(cached.generatedAt, "2026-12-03T12:00:10.000Z");
  assert.equal(client.calls.length, 1);

  // Passou de 5 min: expira e chama de novo
  wall.now += INCIDENT_CACHE_TTL_MS;
  mono.now += INCIDENT_CACHE_TTL_MS;
  const expired = await service.report();
  assert.equal(expired.source, "ai");
  assert.equal(client.calls.length, 2);

  // Evento novo dentro dos 5 min: resumo mudou -> invalida o cache e chama de novo
  monitor.record({ event: "bad_request", path: "/api/ask", status: 400 }, "198.51.100.9");
  const changed = await service.report();
  assert.equal(changed.source, "ai");
  assert.equal(client.calls.length, 3);
});

test("cliente HTTP de incidente: POST em IA_URL/v1/incident valida contrato e transforma falha em IaError", async () => {
  const req = loadFixture("incident-request.json") as IaIncidentRequest;
  const ok = loadFixture("incident-response-ok.json") as IaIncidentResponse;
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  const fetchWith = (respond: () => Response | Promise<Response>): typeof fetch =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), init });
      return respond();
    }) as typeof fetch;

  const client = new HttpIncidentIaClient("http://ia:8000/", fetchWith(() => Response.json(ok)));
  assert.deepEqual(await client.rewrite(req, new AbortController().signal), ok);
  assert.equal(seen[0]?.url, "http://ia:8000/v1/incident");
  assert.equal(seen[0]?.init?.method, "POST");
  assert.deepEqual(JSON.parse(String(seen[0]?.init?.body)), req);

  const kind = async (fetchImpl: typeof fetch, abort = false): Promise<string> => {
    const controller = new AbortController();
    if (abort) controller.abort();
    try {
      await new HttpIncidentIaClient("http://ia:8000", fetchImpl).rewrite(req, controller.signal);
      return "ok";
    } catch (error) {
      return error instanceof IaError ? error.kind : "other";
    }
  };
  assert.equal(await kind(fetchWith(() => new Response("erro", { status: 500 }))), "unavailable");
  assert.equal(await kind(fetchWith(() => new Response("bad", { status: 400 }))), "invalid");
  assert.equal(await kind(fetchWith(() => new Response("{quebrado"))), "invalid");
  assert.equal(await kind(fetchWith(() => Response.json({ ...(ok as object), extra: 1 }))), "invalid");
  assert.equal(await kind(fetchWith(() => Promise.reject(new Error("ECONNREFUSED")))), "unavailable");
  assert.equal(await kind(fetchWith(() => Promise.reject(new Error("aborted"))), true), "timeout");

  assert.equal(incidentIaClientFromEnv({}), undefined);
  assert.ok(incidentIaClientFromEnv({ LLM_ENABLED: "1", IA_URL: "http://ia:8000" }));
});

// --- Rota GET /api/security/incident -------------------------------------------------------------------------------

test("token ausente/errado: sem INCIDENT_TOKEN responde 404; token errado ou ausente responde 401 no formato ApiError", async () => {
  delete process.env.INCIDENT_TOKEN;
  delete process.env.DATABASE_URL;
  process.env.LLM_ENABLED = "0";

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  const { port } = app.getHttpServer().address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    // Sem INCIDENT_TOKEN: rota desligada (404)
    const disabled = await fetch(`${base}/api/security/incident`);
    assert.equal(disabled.status, 404);
    const disabledBody = (await disabled.json()) as { statusCode: number; message: string };
    assert.equal(disabledBody.statusCode, 404);
    assert.equal(typeof disabledBody.message, "string");

    // Com INCIDENT_TOKEN: sem cabeçalho ou com token errado -> 401 no formato ApiError
    process.env.INCIDENT_TOKEN = "segredo-incidente";
    for (const headers of [undefined, { "x-incident-token": "" }, { "x-incident-token": "errado" }]) {
      const res = await fetch(`${base}/api/security/incident`, { headers });
      assert.equal(res.status, 401);
      const body = (await res.json()) as { statusCode: number; message: string };
      assert.equal(body.statusCode, 401);
      assert.equal(typeof body.message, "string");
    }

    // Dispara eventos reais e consulta com o token certo
    await fetch(`${base}/.env`);
    await fetch(`${base}/wp-login.php`);
    await new Promise((resolve) => setTimeout(resolve, 30));

    const okRes = await fetch(`${base}/api/security/incident`, {
      headers: { "x-incident-token": "segredo-incidente" },
    });
    assert.equal(okRes.status, 200);
    const report = (await okRes.json()) as IncidentReport;
    assert.equal(report.source, "template");
    assert.equal(report.windowMinutes, 60);
    assert.ok(["none", "low", "medium", "high"].includes(report.severity));
    assert.ok(Array.isArray(report.what) && report.what.length > 0);
    assert.ok(Array.isArray(report.where) && report.where.length > 0);
    assert.ok(Array.isArray(report.now) && report.now.length > 0);
    assert.match(report.what.join("\n"), /not_found \(404\)/);
  } finally {
    await app.close();
  }
});

test("limite por IP na rota de incidente: excesso de pedidos responde 429 com retryAfter", async () => {
  assert.equal(incidentLimitFrom({}), 20);
  assert.equal(incidentLimitFrom({ INCIDENT_RATE_LIMIT: "5" }), 5);
  assert.equal(incidentLimitFrom({ INCIDENT_RATE_LIMIT: "0" }), 20);

  const monitor = new SecurityMonitor();
  const controller = new IncidentController(new IncidentService({ monitor }), new RateLimiter(2, 60_000, () => 0));

  delete process.env.INCIDENT_TOKEN;
  await assert.rejects(controller.getIncident("t", "192.0.2.1"), NotFoundException);

  process.env.INCIDENT_TOKEN = "token-teste";
  await assert.rejects(controller.getIncident("errado", "192.0.2.1"), UnauthorizedException);
  const ok = await controller.getIncident("token-teste", "192.0.2.1");
  assert.equal(ok.severity, "none");

  await assert.rejects(controller.getIncident("token-teste", "192.0.2.1"), (err: unknown) => {
    assert.ok(err instanceof HttpException);
    assert.equal(err.getStatus(), 429);
    const body = err.getResponse() as { statusCode: number; message: string; retryAfter: number };
    assert.equal(body.statusCode, 429);
    assert.equal(body.retryAfter, 60);
    assert.equal(typeof body.message, "string");
    return true;
  });

  // Outro IP continua respondendo
  assert.equal((await controller.getIncident("token-teste", "192.0.2.2")).severity, "none");
});

test("formatIncidentMarkdown: saída determinística sem data variável", async () => {
  const { monitor } = monitorWith();
  monitor.record({ event: "not_found", path: "/.env", status: 404 }, "198.51.100.9");
  const report = await new IncidentService({ monitor, now: () => Date.parse("2026-12-03T12:00:00.000Z") }).report();
  const md = formatIncidentMarkdown(report);
  assert.match(md, /^# Alerta de incidente de segurança/m);
  assert.match(md, /## O que houve/);
  assert.match(md, /## Onde olhar/);
  assert.match(md, /## O que fazer agora/);
  assert.equal(md.includes("2026-12-03"), false, "não imprime data variável");
});

test("simulação de incidente: saída em memória coincide com docs/incidente-exemplo.md", async () => {
  const { report, markdown } = await simulateIncident();
  assert.equal(report.severity, "high");
  assert.equal(report.source, "template");
  const docPath = path.resolve(__dirname, "../../../docs/incidente-exemplo.md");
  const saved = readFileSync(docPath, "utf8").replace(/\r\n/g, "\n").trim();
  assert.equal(markdown.replace(/\r\n/g, "\n").trim(), saved);
});

test("faixa 400-429 do modelo fixo: a reescrita que a copia é aceita; número negativo e faixa nova são recusados", async () => {
  const { monitor } = monitorWith();
  for (let i = 0; i < 3; i += 1) monitor.record({ event: "bad_request", path: "/api/ask", status: 400 }, "203.0.113.88");
  for (let i = 0; i < 2; i += 1) monitor.record({ event: "rate_limited", path: "/api/ask", status: 429 }, "203.0.113.88");
  const summary = monitor.summary();
  const template = buildIncidentTemplate(summary);
  assert.match(template.sections.now.join("\n"), /rajada 400-429/, "a frase com a faixa vem do próprio modelo fixo");

  const copied = { ...template.sections, now: ["Para a rajada 400-429, considerar SECURITY_BLOCK=1 com TRUST_PROXY configurado."] };
  assert.deepEqual(verifyIncidentRewrite(summary, template.sections, copied), { ok: true, sections: copied });
  const client = new FakeIncidentIa(() => ({ status: "ok", ...copied, meta: okMeta }));
  assert.equal((await new IncidentService({ monitor, client }).report()).source, "ai");

  // "2-3" é faixa feita só de números do resumo (2 pedidos com 429 e 3 com 400): o modelo fixo não a escreve.
  for (const invented of ["Houve -429 eventos na janela.", "A rajada foi de 400-431 pedidos.", "Cada rede fez de 2-3 pedidos."]) {
    const checked = verifyIncidentRewrite(summary, template.sections, { ...template.sections, what: [invented] });
    assert.equal(checked.ok, false, invented);
  }
});

test("simulação com IA: o alerta sai reescrito, com o prazo do produto, e as perguntas da simulação não vão à IA", async () => {
  const client = new FakeIncidentIa((req) => ({
    status: "ok",
    what: req.template.what.map((line) => line.replace("foram registrados", "a API registrou")),
    where: req.template.where,
    now: req.template.now,
    meta: okMeta,
  }));
  const { report, markdown, summary } = await simulateIncident({ client });
  assert.equal(report.source, "ai");
  assert.equal(report.severity, "high");
  assert.match(markdown, /- \*\*Origem:\*\* IA \(`ai`\)/);
  assert.match(report.what.join("\n"), /a API registrou 64 eventos/);
  assert.equal(client.calls.length, 1, "só a reescrita do alerta chama a IA");
  assert.equal(client.calls[0]?.deadlineMs, 10_000);
  assert.deepEqual(client.calls[0]?.summary.events, summary.events);
});

/** As três seções de um alerta em Markdown, no formato de `formatIncidentMarkdown`. */
function sectionsOf(markdown: string): { what: string[]; where: string[]; now: string[] } {
  const titles: Record<string, "what" | "where" | "now"> = { "## O que houve": "what", "## Onde olhar": "where", "## O que fazer agora": "now" };
  const sections: { what: string[]; where: string[]; now: string[] } = { what: [], where: [], now: [] };
  let current: "what" | "where" | "now" | undefined;
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (line.startsWith("## ")) current = titles[line.trim()];
    else if (current && line.startsWith("- ")) sections[current].push(line.slice(2));
  }
  return sections;
}

test("exemplo da IA publicado: docs/incidente-exemplo-ia.md descreve o incidente simulado e passa na conferência do código", async () => {
  const { report, summary } = await simulateIncident();
  const docPath = path.resolve(__dirname, "../../../docs/incidente-exemplo-ia.md");
  const saved = readFileSync(docPath, "utf8");
  assert.match(saved, /- \*\*Gravidade:\*\* alto \(`high`\)/);
  assert.ok(saved.includes(`- **Janela:** ${report.windowMinutes} minutos`), "a janela publicada é a da simulação");
  assert.match(saved, /- \*\*Origem:\*\* IA \(`ai`\)/);

  const published = sectionsOf(saved);
  for (const part of [published.what, published.where, published.now]) assert.ok(part.length > 0, "as três seções têm texto");
  const template = { what: report.what, where: report.where, now: report.now };
  assert.notDeepEqual(published, template, "o texto publicado não é o do modelo fixo");
  const checked = verifyIncidentRewrite(summary, template, published);
  assert.deepEqual(checked, { ok: true, sections: published });
});
