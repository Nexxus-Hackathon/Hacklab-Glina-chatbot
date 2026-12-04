import "reflect-metadata";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { spokenText } from "@app/contract";
import type { Answer, ApiError, Transcript } from "@app/contract";
import { AppModule, configureApp } from "./app.module";
import { NOT_AN_ANSWER_TEXT, NOT_A_RECORDING_TEXT, VOICE_DOWN_TEXT } from "./controllers";
import { chromeRecording, webmOpus } from "./voice.fixture";

/**
 * AS ROTAS DE VOZ, DE PONTA A PONTA. A API inteira sobe na própria máquina, como em main.ts, e fala com um ElevenLabs
 * de mentira, também na própria máquina (ELEVENLABS_URL): sem rede. Confere que só a resposta dada pelo /ask é lida,
 * que só a gravação da tela (WebM com Opus, até 35 s) chega ao serviço, inteira, que a resposta sai como audio/mpeg e
 * que a falha do serviço vira 503 no formato do contrato.
 */

const MP3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 21, 7, 7]);
const KEY = "chave-de-teste";
const ENV = ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "ELEVENLABS_URL", "ELEVENLABS_TTS_MODEL", "ELEVENLABS_STT_MODEL", "VOICE_RATE_LIMIT", "LLM_ENABLED", "DATABASE_URL"] as const;
const saved = new Map<string, string | undefined>(ENV.map((name) => [name, process.env[name]]));

interface UpstreamCall {
  path: string;
  key: string | undefined;
  type: string;
  body: Buffer;
}

let upstream: Server;
let app: NestExpressApplication;
let base = "";
const calls: UpstreamCall[] = [];
/** Com `true`, o ElevenLabs de mentira responde 500. */
let down = false;

before(async () => {
  upstream = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const key = req.headers["xi-api-key"];
      calls.push({ path: req.url ?? "", key: typeof key === "string" ? key : undefined, type: req.headers["content-type"] ?? "", body });
      if (down) {
        res.writeHead(500, { "Content-Type": "application/json" }).end('{"detail":"erro do serviço"}');
      } else if (req.url === "/v1/text-to-speech/voz-da-lina") {
        res.writeHead(200, { "Content-Type": "audio/mpeg" }).end(MP3);
      } else if (req.url === "/v1/speech-to-text") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ language_code: "por", text: " Posso pedir o resgate\ncom 20 dias? ", words: [] }));
      } else {
        res.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const { port: upstreamPort } = upstream.address() as AddressInfo;

  delete process.env.DATABASE_URL;
  delete process.env.ELEVENLABS_TTS_MODEL;
  delete process.env.ELEVENLABS_STT_MODEL;
  process.env.LLM_ENABLED = "0";
  process.env.ELEVENLABS_API_KEY = KEY;
  process.env.ELEVENLABS_VOICE_ID = "voz-da-lina";
  process.env.ELEVENLABS_URL = `http://127.0.0.1:${upstreamPort}`;
  process.env.VOICE_RATE_LIMIT = "100";
  app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  const { port } = app.getHttpServer().address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;
});

after(async () => {
  await app.close();
  await new Promise((resolve) => upstream.close(resolve));
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const speak = (text: string) => fetch(`${base}/voice/speak`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, lang: "pt" }) });

/** Pergunta à Lina e devolve o texto que o "Ouvir" da tela manda ler. */
async function answerText(question: string): Promise<string> {
  const res = await fetch(`${base}/ask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) });
  assert.equal(res.status, 200);
  return spokenText((await res.json()) as Answer);
}
const transcribe = (audio: Uint8Array, type = "audio/webm") => fetch(`${base}/voice/transcribe?lang=pt`, { method: "POST", headers: { "Content-Type": type }, body: new Uint8Array(audio) });

test("Ouvir a resposta: POST /api/voice/speak devolve o áudio da resposta da Lina como audio/mpeg", async () => {
  const text = await answerText("Posso pedir o resgate com 20 dias?");
  const start = calls.length;
  const res = await speak(text);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "audio/mpeg");
  assert.equal(res.headers.get("content-length"), String(MP3.length));
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), MP3);

  const [call] = calls.slice(start);
  assert.equal(call?.key, KEY);
  assert.deepEqual(JSON.parse(call!.body.toString("utf8")), { text, model_id: "eleven_multilingual_v2" });
});

test("Mesma frase, um pedido só: a segunda leitura não chega ao serviço", async () => {
  const text = await answerText("Posso pedir o resgate com 20 dias?");
  const start = calls.length;
  const again = await speak(text);
  assert.equal(again.status, 200);
  assert.deepEqual(Buffer.from(await again.arrayBuffer()), MP3);
  assert.equal(calls.length, start);
});

test("Só lê o que a Lina respondeu: texto que não é de nenhuma resposta recebe 400 e não chega ao serviço", async () => {
  const start = calls.length;
  const res = await speak("Um texto qualquer, que a Lina nunca disse.");
  assert.equal(res.status, 400);
  assert.deepEqual((await res.json()) as ApiError, { statusCode: 400, message: NOT_AN_ANSWER_TEXT, error: "Bad Request" });
  assert.equal(calls.length, start);
});

test("Ditar a pergunta: POST /api/voice/transcribe manda o áudio inteiro ao serviço e devolve { text, lang }", async () => {
  const start = calls.length;
  const audio = chromeRecording();
  const res = await transcribe(audio, "audio/webm;codecs=opus");
  assert.equal(res.status, 200);
  const body = (await res.json()) as Transcript;
  assert.deepEqual(body, { text: "Posso pedir o resgate com 20 dias?", lang: "pt" });

  const [call] = calls.slice(start);
  assert.equal(call?.path, "/v1/speech-to-text");
  assert.equal(call?.key, KEY);
  assert.match(call!.type, /^multipart\/form-data; boundary=/);
  assert.ok(call!.body.includes(audio), "o áudio chega ao serviço byte a byte");
  assert.ok(call!.body.includes('name="model_id"') && call!.body.includes("scribe_v2"));
});

test("Serviço fora do ar, 503: o erro do serviço vira 503 no formato do contrato, sem o detalhe do serviço", async () => {
  const text = await answerText("Qual é a taxa de administração?");
  down = true;
  try {
    const res = await speak(text);
    assert.equal(res.status, 503);
    assert.deepEqual((await res.json()) as ApiError, { statusCode: 503, message: VOICE_DOWN_TEXT });
  } finally {
    down = false;
  }
  // o serviço voltou: a mesma resposta é lida, e a falha não gastou o teto
  assert.equal((await speak(text)).status, 200);
});

test("Serviço fora do ar, 503: a pergunta falada também recebe 503, e volta quando o serviço volta", async () => {
  down = true;
  try {
    const res = await transcribe(webmOpus(150));
    assert.equal(res.status, 503);
    assert.deepEqual((await res.json()) as ApiError, { statusCode: 503, message: VOICE_DOWN_TEXT });
  } finally {
    down = false;
  }
  assert.equal((await transcribe(webmOpus(150))).status, 200);
});

test("Áudio que não é a gravação da tela: outro conteúdo, outro codec ou mais de 35 s recebe 400 e não chega ao serviço", async () => {
  const start = calls.length;
  const refused = [
    new Uint8Array(4096).map((_, i) => (i * 31) % 251),
    webmOpus(150, { codec: "A_VORBIS" }),
    // 10 minutos em menos de 200 kB
    webmOpus(10_000, { toc: 0x18, packetBytes: 2 }),
  ];
  for (const audio of refused) {
    const res = await transcribe(audio);
    assert.equal(res.status, 400);
    assert.deepEqual((await res.json()) as ApiError, { statusCode: 400, message: NOT_A_RECORDING_TEXT, error: "Bad Request" });
  }
  assert.equal(calls.length, start);
  // no limite: 35 s passam
  assert.equal((await transcribe(webmOpus(1750))).status, 200);
  assert.equal(calls.length, start + 1);
});

test("Áudio grande demais: mais de 1 MB responde 413 sem chamar o serviço", async () => {
  const start = calls.length;
  const res = await transcribe(new Uint8Array(1024 * 1024 + 1));
  assert.equal(res.status, 413);
  assert.equal(((await res.json()) as ApiError).statusCode, 413);
  assert.equal(calls.length, start);
});

test("Áudio comprimido no caminho: corpo com Content-Encoding não é aberto pela API nem chega ao serviço", async () => {
  const start = calls.length;
  const res = await fetch(`${base}/voice/transcribe?lang=pt`, {
    method: "POST",
    headers: { "Content-Type": "audio/webm", "Content-Encoding": "gzip" },
    body: new Uint8Array(gzipSync(webmOpus(150))),
  });
  assert.equal(res.status, 415);
  assert.equal(calls.length, start);
});

test("Pedido sem áudio, com outro tipo ou sem idioma responde 400 sem chamar o serviço", async () => {
  const start = calls.length;
  assert.equal((await transcribe(new Uint8Array(0))).status, 400);
  assert.equal((await fetch(`${base}/voice/transcribe?lang=pt`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 400);
  assert.equal((await fetch(`${base}/voice/transcribe`, { method: "POST", headers: { "Content-Type": "audio/webm" }, body: new Uint8Array(8) })).status, 400);
  assert.equal((await speak("   ")).status, 400);
  assert.equal(calls.length, start);
});
