import assert from "node:assert/strict";
import { test } from "node:test";
import { chromeRecording, webmOpus } from "./voice.fixture";
import { webmOpusSeconds } from "./webm";

/**
 * A duração do áudio, lida do arquivo antes de ele ir ao serviço de voz (webm.ts).
 */

test("Gravação do navegador: a duração lida do arquivo é a da gravação", () => {
  const seconds = webmOpusSeconds(chromeRecording(), 35);
  assert.ok(seconds !== null && seconds > 0.5 && seconds < 0.8, `0,6 s gravados, lidos ${seconds}`);
  // 250 pacotes de 20 ms, com os elementos "até o fim" de uma gravação ao vivo
  assert.equal(webmOpusSeconds(webmOpus(250), 35), 5);
  // cada pacote num Block dentro de um BlockGroup, como outros gravadores escrevem
  assert.equal(webmOpusSeconds(webmOpus(250, { grouped: true }), 35), 5);
  // no limite: 35 s passam, 35,02 s não
  assert.equal(webmOpusSeconds(webmOpus(1750), 35), 35);
  assert.equal(webmOpusSeconds(webmOpus(1751), 35), 35.02);
});

test("Gravação longa em taxa baixa: o arquivo pequeno não esconde os minutos", () => {
  // 10 minutos em pacotes de 60 ms com 3 bytes cada: menos de 200 kB
  const long = webmOpus(10_000, { toc: 0x18, packetBytes: 2 });
  assert.ok(long.length < 200_000);
  const seconds = webmOpusSeconds(long, 35);
  assert.ok(seconds !== null && seconds > 35 && seconds < 36, "para de somar ao passar do máximo");
});

test("Duração declarada e marcas de tempo: vale a maior medida, e outra unidade de tempo é recusada", () => {
  // 1 s de pacotes, e o cabeçalho diz o mesmo
  assert.equal(webmOpusSeconds(webmOpus(50, { declaredMs: 1000, timeScale: 1_000_000 }), 35), 1);
  // 1 s de pacotes num arquivo que declara 10 minutos
  assert.equal(webmOpusSeconds(webmOpus(50, { declaredMs: 600_000 }), 35), 600);
  // 1 s de pacotes e mais um, 10 minutos depois
  const gap = webmOpusSeconds(webmOpus(50, { gapMs: 600_000 }), 35);
  assert.ok(gap !== null && gap > 600 && gap < 601, `lidos ${gap}`);
  // marcas de tempo em segundos, e não em milissegundos
  assert.equal(webmOpusSeconds(webmOpus(50, { timeScale: 1_000_000_000 }), 35), null);
  // duração que não é um número de milissegundos
  assert.equal(webmOpusSeconds(webmOpus(50, { declaredMs: Number.NaN }), 35), null);
  assert.equal(webmOpusSeconds(webmOpus(50, { declaredMs: -1 }), 35), null);
  assert.equal(webmOpusSeconds(webmOpus(50, { declaredMs: Number.POSITIVE_INFINITY }), 35), null);
});

test("Pacote Opus: um, dois ou vários quadros, nunca mais de 120 ms", () => {
  const one = (toc: number, second = 0x55) => {
    const data = webmOpus(1, { toc, packetBytes: 1 });
    data[data.length - 1] = second;
    return webmOpusSeconds(data, 35);
  };
  assert.equal(one(0xf8), 0.02, "CELT, 20 ms, um quadro");
  assert.equal(one(0xf9), 0.04, "dois quadros de 20 ms");
  assert.equal(one(0x18), 0.06, "SILK, 60 ms");
  assert.equal(one(0x1b, 2), 0.12, "dois quadros de 60 ms contados no segundo byte");
  assert.equal(one(0x83, 48), 0.12, "48 quadros de 2,5 ms");
  assert.equal(one(0x1b, 3), null, "três quadros de 60 ms passam de 120 ms");
  assert.equal(one(0x1b, 0), null, "nenhum quadro");
});

test("Fora do que a tela grava: outro formato, outro codec, pacotes agrupados, conteúdo comprimido, duas faixas ou arquivo cortado", () => {
  assert.equal(webmOpusSeconds(Buffer.from("RIFF\0\0\0\0WAVEfmt "), 35), null);
  assert.equal(webmOpusSeconds(Buffer.alloc(0), 35), null);
  assert.equal(webmOpusSeconds(webmOpus(50, { codec: "A_VORBIS" }), 35), null);
  assert.equal(webmOpusSeconds(webmOpus(50, { lacing: true }), 35), null);
  // com o conteúdo comprimido, o primeiro byte guardado não é o primeiro byte do pacote que o serviço toca
  assert.equal(webmOpusSeconds(webmOpus(50, { encoded: true }), 35), null);
  assert.equal(webmOpusSeconds(webmOpus(50, { tracks: 2 }), 35), null);
  assert.equal(webmOpusSeconds(webmOpus(50, { tracks: 0 }), 35), null);
  const whole = webmOpus(50);
  assert.equal(webmOpusSeconds(whole.subarray(0, whole.length - 5), 35), null);
  const recording = chromeRecording();
  assert.equal(webmOpusSeconds(recording.subarray(0, recording.length - 9), 35), null);
});
