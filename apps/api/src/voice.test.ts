import assert from "node:assert/strict";
import { test } from "node:test";
import { ElevenLabsVoice, SpokenAnswers, VoiceRejected, VoiceUnavailable } from "./voice";
import type { ElevenLabsOptions } from "./voice";
import { chromeRecording, webmOpus } from "./voice.fixture";

/**
 * O serviço de voz (voice.ts) com um ElevenLabs de mentira no lugar do `fetch`: nenhum teste chama a rede.
 */

interface Call {
  url: string;
  init: RequestInit;
}

const MP3 = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3, 4, 5]);
const KEY = "chave-de-teste";
/** Uma pergunta falada de 3 s: 150 pacotes Opus de 20 ms, na forma do que o navegador grava. */
const AUDIO = webmOpus(150);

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
const rejected = (reason: string) => (error: unknown) => error instanceof VoiceRejected && error.reason === reason;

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

test("Mesma frase, um pedido só: quem pede a frase enquanto ela é lida espera a mesma chamada", async () => {
  let release: (res: Response) => void = () => undefined;
  const upstream = fakeFetch(() => new Promise<Response>((resolve) => (release = resolve)));
  const service = voice({ fetch: upstream.fetch });
  const both = Promise.all([service.speak("Ainda não.", "pt", "198.51.100.1"), service.speak("Ainda não.", "pt", "198.51.100.2")]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(upstream.calls.length, 1);
  release(new Response(MP3, { status: 200 }));
  const [first, second] = await both;
  assert.deepEqual([...first], [...MP3]);
  assert.equal(second, first);
});

test("Mesma frase, um pedido só: no multilingual v2 o idioma não muda o áudio; no v2.5, muda", async () => {
  const upstream = fakeFetch();
  const service = voice({ fetch: upstream.fetch });
  await service.speak("Ainda não.", "pt");
  await service.speak("Ainda não.", "en");
  assert.equal(upstream.calls.length, 1);

  const flash = fakeFetch();
  const fast = voice({ fetch: flash.fetch, ttsModel: "eleven_flash_v2_5" });
  await fast.speak("Ainda não.", "pt");
  await fast.speak("Ainda não.", "en");
  assert.equal(flash.calls.length, 2);
});

test("Mesma frase, um pedido só: a memória tem tamanho máximo e solta o áudio pedido há mais tempo", async () => {
  const upstream = fakeFetch();
  const service = voice({ fetch: upstream.fetch, cacheBytes: MP3.length * 2 });
  await service.speak("um", "pt");
  await service.speak("dois", "pt");
  await service.speak("três", "pt");
  assert.equal(upstream.calls.length, 3);
  // "um" saiu; pedir "dois" de novo deixa "três" como o pedido há mais tempo
  await service.speak("dois", "pt");
  assert.equal(upstream.calls.length, 3, "os dois mais novos continuam na memória");
  await service.speak("um", "pt");
  assert.equal(upstream.calls.length, 4, "o mais antigo tinha saído");
  await service.speak("dois", "pt");
  assert.equal(upstream.calls.length, 4, "o pedido de novo ficou");
  await service.speak("três", "pt");
  assert.equal(upstream.calls.length, 5, "o pedido há mais tempo saiu");
});

test("Ditar a pergunta: manda o áudio com o modelo e o idioma, e devolve o texto limpo, com no máximo 500 caracteres", async () => {
  const upstream = fakeFetch(() => Response.json({ language_code: "por", text: "  Posso pedir o resgate\n com 20 dias?  ", words: [] }));
  const service = voice({ fetch: upstream.fetch });
  const text = await service.transcribe(AUDIO, "pt");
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
  assert.ok(Buffer.from(await file.arrayBuffer()).equals(AUDIO), "o áudio chega ao serviço como foi gravado");

  const long = fakeFetch(() => Response.json({ text: "a".repeat(800) }));
  assert.equal((await voice({ fetch: long.fetch }).transcribe(AUDIO, "en")).length, 500);
  const silent = fakeFetch(() => Response.json({ text: "" }));
  assert.equal(await voice({ fetch: silent.fetch }).transcribe(AUDIO, "pt"), "");
});

test("Ditar a pergunta: a gravação de verdade do Chrome passa, e o teto desconta os segundos dela", async () => {
  const upstream = fakeFetch(() => Response.json({ text: "oi" }));
  const service = voice({ fetch: upstream.fetch, dailyAudioSeconds: 2 });
  // 0,6 s de gravação contam 1 segundo: cabem duas no teto de 2
  assert.equal(await service.transcribe(chromeRecording(), "pt"), "oi");
  assert.equal(await service.transcribe(chromeRecording(), "pt"), "oi");
  await assert.rejects(service.transcribe(chromeRecording(), "pt"), unavailable("daily budget"));
  assert.equal(upstream.calls.length, 2);
});

test("Áudio que não é a gravação da tela: outro formato, outro codec ou mais de 35 s não chega ao serviço nem gasta o teto", async () => {
  const lines: string[] = [];
  const upstream = fakeFetch(() => Response.json({ text: "oi" }));
  const service = voice({ fetch: upstream.fetch, dailyAudioSeconds: 3, log: (line) => lines.push(line) });
  await assert.rejects(service.transcribe(Buffer.from("RIFF\0\0\0\0WAVEfmt "), "pt"), rejected("not a recording"));
  await assert.rejects(service.transcribe(webmOpus(150, { codec: "A_VORBIS" }), "pt"), rejected("not a recording"));
  await assert.rejects(service.transcribe(webmOpus(150, { lacing: true }), "pt"), rejected("not a recording"));
  // 10 minutos em menos de 200 kB: o serviço cobraria os 10 minutos
  await assert.rejects(service.transcribe(webmOpus(10_000, { toc: 0x18, packetBytes: 2 }), "pt"), rejected("too long"));
  assert.equal(upstream.calls.length, 0);
  assert.deepEqual(
    lines.map((line) => line.replace(/bytes=\d+/, "bytes=N")),
    [
      "transcribe refused: not a webm/opus recording bytes=N",
      "transcribe refused: not a webm/opus recording bytes=N",
      "transcribe refused: not a webm/opus recording bytes=N",
      "transcribe refused: too long bytes=N",
    ],
  );
  // nada foi descontado: a gravação de 3 s ainda cabe no teto de 3
  assert.equal(await service.transcribe(AUDIO, "pt"), "oi");
});

test("Serviço fora do ar, 503: erro do serviço, chave recusada, rede e demora viram VoiceUnavailable", async () => {
  const broken = fakeFetch(() => new Response('{"detail":"quota"}', { status: 500 }));
  await assert.rejects(voice({ fetch: broken.fetch }).speak("Oi.", "pt"), unavailable("status 500"));
  const denied = fakeFetch(() => new Response("{}", { status: 401 }));
  await assert.rejects(voice({ fetch: denied.fetch }).transcribe(AUDIO, "pt"), unavailable("status 401"));
  const offline = fakeFetch(() => Promise.reject(new TypeError("fetch failed")));
  await assert.rejects(voice({ fetch: offline.fetch }).speak("Oi.", "pt"), unavailable("network"));
  const empty = fakeFetch(() => new Response(new Uint8Array(0), { status: 200 }));
  await assert.rejects(voice({ fetch: empty.fetch }).speak("Oi.", "pt"), unavailable("empty audio"));
  const garbled = fakeFetch(() => new Response("<html>", { status: 200 }));
  await assert.rejects(voice({ fetch: garbled.fetch }).transcribe(AUDIO, "pt"), unavailable("unreadable answer"));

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
  const service = voice({ fetch: upstream.fetch, dailyChars: 10, dailyAudioSeconds: 6, now: () => now });

  await service.speak("12345678", "pt");
  await assert.rejects(service.speak("abcdefgh", "pt"), unavailable("daily budget"));
  await service.transcribe(AUDIO, "pt");
  await service.transcribe(AUDIO, "pt");
  await assert.rejects(service.transcribe(AUDIO, "pt"), unavailable("daily budget"));
  assert.equal(upstream.calls.length, 3, "as recusadas não chegam ao serviço");

  now = Date.parse("2026-12-05T00:00:01Z");
  await service.speak("abcdefgh", "pt");
  await service.transcribe(AUDIO, "pt");
  assert.equal(upstream.calls.length, 5);
});

test("Teto do dia: cada IP tem o seu, e um IP não gasta o dos outros", async () => {
  const upstream = fakeFetch();
  const service = voice({ fetch: upstream.fetch, dailyChars: 100, dailyCharsPerIp: 10 });
  await service.speak("12345678", "pt", "198.51.100.1");
  await assert.rejects(service.speak("abcdefgh", "pt", "198.51.100.1"), unavailable("daily budget"));
  await service.speak("abcdefgh", "pt", "198.51.100.2");
  // o que já está na memória não conta para ninguém
  await service.speak("abcdefgh", "pt", "198.51.100.1");
  assert.equal(upstream.calls.length, 2);

  // o microfone também: 3 s de áudio por IP neste teste
  const heard = fakeFetch(() => Response.json({ text: "oi" }));
  const listening = voice({ fetch: heard.fetch, dailyAudioSeconds: 100, dailyAudioSecondsPerIp: 3 });
  await listening.transcribe(AUDIO, "pt", "198.51.100.1");
  await assert.rejects(listening.transcribe(AUDIO, "pt", "198.51.100.1"), unavailable("daily budget"));
  await listening.transcribe(AUDIO, "pt", "198.51.100.2");
  assert.equal(heard.calls.length, 2);
});

test("Teto do dia: falha em que o serviço não trabalhou devolve o que foi descontado", async () => {
  let down = true;
  const upstream = fakeFetch((call) => {
    if (down) return new Response("{}", { status: 500 });
    return call.url.endsWith("/v1/speech-to-text") ? Response.json({ text: "oi" }) : new Response(MP3, { status: 200 });
  });
  const service = voice({ fetch: upstream.fetch, dailyChars: 10, dailyAudioSeconds: 3 });
  await assert.rejects(service.speak("12345678", "pt"), unavailable("status 500"));
  await assert.rejects(service.transcribe(AUDIO, "pt"), unavailable("status 500"));
  down = false;
  await service.speak("12345678", "pt");
  assert.equal(await service.transcribe(AUDIO, "pt"), "oi");
});

test("Teto do dia: falha de uma chamada que atravessou a virada do dia não devolve nada na conta do dia novo", async () => {
  let now = Date.parse("2026-12-04T23:59:58Z");
  let fail: (res: Response) => void = () => undefined;
  let hold = true;
  const upstream = fakeFetch(() => (hold ? new Promise<Response>((resolve) => (fail = resolve)) : new Response(MP3, { status: 200 })));
  const service = voice({ fetch: upstream.fetch, dailyChars: 10, now: () => now });
  const yesterday = service.speak("12345678", "pt");
  await new Promise((resolve) => setImmediate(resolve));
  hold = false;
  // o dia virou: a conta zera, e outro pedido gasta 5 dos 10 caracteres do dia novo
  now = Date.parse("2026-12-05T00:00:01Z");
  await service.speak("abcde", "pt");
  fail(new Response("{}", { status: 500 }));
  await assert.rejects(yesterday, unavailable("status 500"));
  // os 8 caracteres de ontem não voltam para hoje: 5 gastos, 6 não cabem, 5 cabem
  await assert.rejects(service.speak("fghijk", "pt"), unavailable("daily budget"));
  await service.speak("fghij", "pt");
});

test("Tempo máximo: valor acima do limite na configuração vale o limite, e a chamada não é cortada na hora", async () => {
  const upstream = fakeFetch(() => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(MP3, { status: 200 })), 30)));
  const audio = await voice({ fetch: upstream.fetch, timeoutMs: 3_000_000_000 }).speak("Oi.", "pt");
  assert.deepEqual([...audio], [...MP3]);
});

test("Serviço ocupado: além das chamadas simultâneas permitidas, recusa sem chamar o serviço e sem gastar o teto", async () => {
  const waiting: ((res: Response) => void)[] = [];
  let hold = true;
  const upstream = fakeFetch(() => (hold ? new Promise<Response>((resolve) => waiting.push(resolve)) : new Response(MP3, { status: 200 })));
  const service = voice({ fetch: upstream.fetch, maxConcurrent: 2, dailyChars: 12 });
  const first = service.speak("um", "pt");
  const second = service.speak("dois", "pt");
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(service.speak("três", "pt"), unavailable("busy"));
  await assert.rejects(service.transcribe(AUDIO, "pt"), unavailable("busy"));
  assert.equal(upstream.calls.length, 2);
  hold = false;
  for (const answer of waiting) answer(new Response(MP3, { status: 200 }));
  await Promise.all([first, second]);
  // as vagas voltaram, e a recusada não gastou nada: cabem os 6 caracteres que faltam no teto de 12
  await service.speak("quatro", "pt");
  assert.equal(upstream.calls.length, 3);
});

test("Só lê o que a Lina respondeu: a lista guarda as últimas respostas pelo hash e solta a mais antiga", () => {
  const spoken = new SpokenAnswers(2);
  assert.equal(spoken.has("Ainda não."), false);
  spoken.remember("Ainda não.");
  spoken.remember("Sim, já pode pedir.");
  assert.ok(spoken.has("Ainda não.") && spoken.has("Sim, já pode pedir."));
  assert.equal(spoken.has("ainda não."), false, "só o texto exato");
  // lembrar de novo põe a resposta no fim da fila
  spoken.remember("Ainda não.");
  spoken.remember("Não sei.");
  assert.ok(spoken.has("Ainda não.") && spoken.has("Não sei."));
  assert.equal(spoken.has("Sim, já pode pedir."), false);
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
  await service.transcribe(AUDIO, "pt");

  assert.equal(lines.length, 4);
  assert.match(lines[0]!, /^speak chars=13 cache=miss bytes=8 ms=\d+$/);
  assert.equal(lines[1], "speak chars=13 cache=hit");
  assert.equal(lines[2], "speak failed: status 422");
  assert.match(lines[3]!, /^transcribe bytes=\d+ seconds=3 chars=24 ms=\d+$/);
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
  assert.equal(await noVoice.transcribe(AUDIO, "pt"), "oi");

  const fromEnv = ElevenLabsVoice.fromEnv({ ELEVENLABS_API_KEY: KEY, ELEVENLABS_VOICE_ID: "voz", VOICE_DAILY_CHARS: "abc", VOICE_TIMEOUT_MS: "-1" });
  assert.ok(fromEnv?.canSpeak);
});
