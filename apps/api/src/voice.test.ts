import assert from "node:assert/strict";
import { test } from "node:test";
import { ElevenLabsVoice, VoiceUnavailable } from "./voice";
import type { ElevenLabsOptions } from "./voice";

/**
 * O serviço de voz (voice.ts) com um ElevenLabs de mentira no lugar do `fetch`: nenhum teste chama a rede.
 */

interface Call {
  url: string;
  init: RequestInit;
}

const MP3 = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3, 4, 5]);
const KEY = "chave-de-teste";

/** Um `fetch` de mentira: anota cada chamada e responde o que `answer` devolver. */
function fakeFetch(answer: (call: Call) => Response | Promise<Response> = () => new Response(MP3, { status: 200 })) {
  const calls: Call[] = [];
  const run = async (input: Parameters<typeof fetch>[0], init: RequestInit = {}): Promise<Response> => {
    const call = { url: String(input), init };
    calls.push(call);
    return answer(call);
  };
  return { calls, fetch: run as typeof fetch };
}

function voice(options: Partial<ElevenLabsOptions> = {}): ElevenLabsVoice {
  return new ElevenLabsVoice({ apiKey: KEY, voiceId: "voz-da-lina", ...options });
}

const unavailable = (reason: string) => (error: unknown) => error instanceof VoiceUnavailable && error.reason === reason;

test("Ouvir a resposta: pede o áudio ao serviço com a chave, a voz e o modelo, e devolve os bytes", async () => {
  const upstream = fakeFetch();
  const audio = await voice({ fetch: upstream.fetch }).speak("Ainda não. Faltam 10 dias.", "pt");
  assert.deepEqual([...audio], [...MP3]);
  assert.equal(upstream.calls.length, 1);
  const { url, init } = upstream.calls[0]!;
  assert.equal(url, "https://api.elevenlabs.io/v1/text-to-speech/voz-da-lina");
  assert.equal(init.method, "POST");
  assert.equal((init.headers as Record<string, string>)["xi-api-key"], KEY);
  // o multilingual v2 reconhece o idioma pelo texto e recusa o campo language_code
  assert.deepEqual(JSON.parse(String(init.body)), { text: "Ainda não. Faltam 10 dias.", model_id: "eleven_multilingual_v2" });
});

test("Ouvir a resposta: modelo v2.5 leva o idioma da resposta", async () => {
  const upstream = fakeFetch();
  await voice({ fetch: upstream.fetch, ttsModel: "eleven_flash_v2_5" }).speak("Ainda não.", "pt");
  assert.deepEqual(JSON.parse(String(upstream.calls[0]!.init.body)), { text: "Ainda não.", model_id: "eleven_flash_v2_5", language_code: "pt" });
});

test("Mesma frase, um pedido só: o áudio já lido sai da memória e não gasta o teto do dia", async () => {
  const upstream = fakeFetch();
  const service = voice({ fetch: upstream.fetch, dailyChars: 12 });
  const first = await service.speak("Ainda não.", "pt");
  for (let i = 0; i < 5; i++) assert.deepEqual([...(await service.speak("Ainda não.", "pt"))], [...first]);
  assert.equal(upstream.calls.length, 1, "um pedido só para a mesma frase");
  // outra frase é outro pedido, e aqui ela já não cabe no teto de 12 caracteres
  await assert.rejects(service.speak("Sim.", "pt"), unavailable("daily budget"));
  assert.equal(upstream.calls.length, 1);
});

test("Mesma frase, um pedido só: a memória tem tamanho máximo e solta o áudio mais antigo", async () => {
  const upstream = fakeFetch();
  const service = voice({ fetch: upstream.fetch, cacheBytes: MP3.length * 2 });
  await service.speak("um", "pt");
  await service.speak("dois", "pt");
  await service.speak("três", "pt");
  assert.equal(upstream.calls.length, 3);
  await service.speak("três", "pt");
  await service.speak("dois", "pt");
  assert.equal(upstream.calls.length, 3, "os dois mais novos continuam na memória");
  await service.speak("um", "pt");
  assert.equal(upstream.calls.length, 4, "o mais antigo saiu");
});

test("Ditar a pergunta: manda o áudio com o modelo e o idioma, e devolve o texto limpo, com no máximo 500 caracteres", async () => {
  const upstream = fakeFetch(() => Response.json({ language_code: "por", text: "  Posso pedir o resgate\n com 20 dias?  ", words: [] }));
  const service = voice({ fetch: upstream.fetch });
  const text = await service.transcribe(Buffer.from([9, 8, 7, 6]), "audio/webm;codecs=opus", "pt");
  assert.equal(text, "Posso pedir o resgate com 20 dias?");
  const { url, init } = upstream.calls[0]!;
  assert.equal(url, "https://api.elevenlabs.io/v1/speech-to-text");
  assert.equal((init.headers as Record<string, string>)["xi-api-key"], KEY);
  const form = init.body as FormData;
  assert.equal(form.get("model_id"), "scribe_v2");
  assert.equal(form.get("language_code"), "pt");
  assert.equal(form.get("tag_audio_events"), "false");
  const file = form.get("file") as File;
  assert.equal(file.type, "audio/webm");
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [9, 8, 7, 6]);

  const long = fakeFetch(() => Response.json({ text: "a".repeat(800) }));
  assert.equal((await voice({ fetch: long.fetch }).transcribe(Buffer.from([1]), "audio/webm", "en")).length, 500);
  const silent = fakeFetch(() => Response.json({ text: "" }));
  assert.equal(await voice({ fetch: silent.fetch }).transcribe(Buffer.from([1]), "audio/webm", "pt"), "");
});

test("Serviço fora do ar, 503: erro do serviço, chave recusada, rede e demora viram VoiceUnavailable", async () => {
  const broken = fakeFetch(() => new Response('{"detail":"quota"}', { status: 500 }));
  await assert.rejects(voice({ fetch: broken.fetch }).speak("Oi.", "pt"), unavailable("status 500"));
  const denied = fakeFetch(() => new Response("{}", { status: 401 }));
  await assert.rejects(voice({ fetch: denied.fetch }).transcribe(Buffer.from([1]), "audio/webm", "pt"), unavailable("status 401"));
  const offline = fakeFetch(() => Promise.reject(new TypeError("fetch failed")));
  await assert.rejects(voice({ fetch: offline.fetch }).speak("Oi.", "pt"), unavailable("network"));
  const empty = fakeFetch(() => new Response(new Uint8Array(0), { status: 200 }));
  await assert.rejects(voice({ fetch: empty.fetch }).speak("Oi.", "pt"), unavailable("empty audio"));
  const garbled = fakeFetch(() => new Response("<html>", { status: 200 }));
  await assert.rejects(voice({ fetch: garbled.fetch }).transcribe(Buffer.from([1]), "audio/webm", "pt"), unavailable("unreadable answer"));

  // o serviço que nunca responde é cortado no tempo máximo
  const slow = fakeFetch(
    ({ init }) =>
      new Promise<Response>((_resolve, reject) => {
        // o relógio do tempo máximo não segura o processo do teste: este segura até o corte
        const waiting = setInterval(() => undefined, 5);
        init.signal?.addEventListener("abort", () => {
          clearInterval(waiting);
          reject(init.signal?.reason);
        });
      }),
  );
  await assert.rejects(voice({ fetch: slow.fetch, timeoutMs: 20 }).speak("Oi.", "pt"), unavailable("timeout"));
});

test("Teto do dia: passou do teto, recusa sem chamar o serviço; no dia seguinte, volta", async () => {
  let now = Date.parse("2026-12-04T22:00:00Z");
  const upstream = fakeFetch((call) => (call.url.endsWith("/v1/speech-to-text") ? Response.json({ text: "oi" }) : new Response(MP3, { status: 200 })));
  const service = voice({ fetch: upstream.fetch, dailyChars: 10, dailyTranscripts: 2, now: () => now });

  await service.speak("12345678", "pt");
  await assert.rejects(service.speak("abcdefgh", "pt"), unavailable("daily budget"));
  await service.transcribe(Buffer.from([1]), "audio/webm", "pt");
  await service.transcribe(Buffer.from([1]), "audio/webm", "pt");
  await assert.rejects(service.transcribe(Buffer.from([1]), "audio/webm", "pt"), unavailable("daily budget"));
  assert.equal(upstream.calls.length, 3, "as recusadas não chegam ao serviço");

  now = Date.parse("2026-12-05T00:00:01Z");
  await service.speak("abcdefgh", "pt");
  await service.transcribe(Buffer.from([1]), "audio/webm", "pt");
  assert.equal(upstream.calls.length, 5);
});

test("Nada do que foi dito fica no log: nem o texto lido, nem o transcrito, nem a chave", async () => {
  const lines: string[] = [];
  const upstream = fakeFetch((call) => {
    if (call.url.endsWith("/v1/speech-to-text")) return Response.json({ text: "Quero sacar meu dinheiro" });
    return String(call.init.body).includes("quebra") ? new Response('{"detail":"texto secreto que quebra"}', { status: 422 }) : new Response(MP3, { status: 200 });
  });
  const service = voice({ fetch: upstream.fetch, log: (line) => lines.push(line) });
  await service.speak("texto secreto", "pt");
  await service.speak("texto secreto", "pt");
  await assert.rejects(service.speak("texto secreto que quebra", "pt"));
  await service.transcribe(Buffer.from([1, 2, 3]), "audio/webm", "pt");

  assert.equal(lines.length, 4);
  assert.match(lines[0]!, /^speak chars=13 cache=miss bytes=8 ms=\d+$/);
  assert.equal(lines[1], "speak chars=13 cache=hit");
  assert.equal(lines[2], "speak failed: status 422");
  assert.match(lines[3]!, /^transcribe bytes=3 chars=24 ms=\d+$/);
  for (const line of lines) {
    assert.ok(!line.includes("secreto") && !line.includes("sacar") && !line.includes(KEY), line);
  }
});

test("Sem serviço, 501: sem chave não há serviço, e sem a voz escolhida só o Ouvir fica de fora", async () => {
  assert.equal(ElevenLabsVoice.fromEnv({}), undefined);
  assert.equal(ElevenLabsVoice.fromEnv({ ELEVENLABS_API_KEY: "  " }), undefined);

  const upstream = fakeFetch(() => Response.json({ text: "oi" }));
  const noVoice = new ElevenLabsVoice({ apiKey: KEY, fetch: upstream.fetch });
  assert.equal(noVoice.canSpeak, false);
  await assert.rejects(noVoice.speak("Oi.", "pt"), unavailable("no voice chosen"));
  assert.equal(await noVoice.transcribe(Buffer.from([1]), "audio/webm", "pt"), "oi");

  const fromEnv = ElevenLabsVoice.fromEnv({ ELEVENLABS_API_KEY: KEY, ELEVENLABS_VOICE_ID: "voz", VOICE_DAILY_CHARS: "abc", VOICE_TIMEOUT_MS: "-1" });
  assert.ok(fromEnv?.canSpeak);
});
