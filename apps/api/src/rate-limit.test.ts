import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpException } from "@nestjs/common";
import { ASK_LIMIT_MIN, RateLimiter, askLimitFrom } from "./rate-limit";
import { askController } from "./testing";

test("limite por IP: 30 perguntas em um minuto passam, a 31ª espera", () => {
  let now = 0;
  const limiter = new RateLimiter(30, 60_000, () => now);
  for (let i = 0; i < 30; i += 1) {
    assert.equal(limiter.take("203.0.113.7"), 0, `pergunta ${i + 1}`);
    now += 1_000;
  }
  // a primeira foi em 0 s; agora são 30 s: ela só sai da janela em 60 s
  assert.equal(limiter.take("203.0.113.7"), 30);
});

test("limite por IP: outro IP não é afetado", () => {
  const limiter = new RateLimiter(30, 60_000, () => 0);
  for (let i = 0; i < 30; i += 1) limiter.take("203.0.113.7");
  assert.ok(limiter.take("203.0.113.7") > 0);
  assert.equal(limiter.take("198.51.100.20"), 0);
});

test("limite por IP: a janela desliza, e a pergunta recusada não conta", () => {
  let now = 0;
  const limiter = new RateLimiter(30, 60_000, () => now);
  for (let i = 0; i < 30; i += 1) limiter.take("203.0.113.7");
  now = 59_999;
  assert.equal(limiter.take("203.0.113.7"), 1);
  now = 60_000;
  // as 30 de 0 s saíram da janela; a recusada em 59,999 s não entrou
  for (let i = 0; i < 30; i += 1) assert.equal(limiter.take("203.0.113.7"), 0);
  assert.ok(limiter.take("203.0.113.7") > 0);
});

test("limite por IP: IP que parou de perguntar não fica guardado", () => {
  let now = 0;
  const limiter = new RateLimiter(30, 60_000, () => now);
  limiter.take("203.0.113.7");
  limiter.take("198.51.100.20");
  now = 60_000;
  limiter.take("192.0.2.1");
  assert.equal(limiter.size, 1);
});

test("limite por IP: o valor do .env nunca fica abaixo de 30 por minuto", () => {
  assert.equal(ASK_LIMIT_MIN, 30);
  assert.equal(askLimitFrom(undefined), 30);
  assert.equal(askLimitFrom(""), 30);
  assert.equal(askLimitFrom("10"), 30);
  assert.equal(askLimitFrom("abc"), 30);
  assert.equal(askLimitFrom("120"), 120);
});

test("POST ask: a 31ª pergunta do mesmo IP em um minuto responde 429 amigável, no formato do contrato", async () => {
  const ask = askController({ limiter: new RateLimiter(30, 60_000, () => 0) });
  for (let i = 0; i < 30; i += 1) assert.equal((await ask.ask({ question: "Quanto custa cada operação?" }, "203.0.113.7")).kind, "answered");
  let caught: unknown;
  try {
    await ask.ask({ question: "Quanto custa cada operação?" }, "203.0.113.7");
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof HttpException);
  assert.equal(caught.getStatus(), 429);
  assert.deepEqual(caught.getResponse(), {
    statusCode: 429,
    message: "Muitas perguntas em pouco tempo. Espere um pouco e pergunte de novo.",
    retryAfter: 60,
  });
  // outro IP continua perguntando
  assert.equal((await ask.ask({ question: "Quanto custa cada operação?" }, "198.51.100.20")).kind, "answered");
});
