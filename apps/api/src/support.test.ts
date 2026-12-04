import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { BadRequestException, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { isProtocol } from "@app/contract";
import { FeedbackController, HandoffController, NO_VOICE_TEXT, VoiceController } from "./controllers";
import { RateLimiter } from "./rate-limit";
import { SupportDesk, quoted } from "./support";
import { askController } from "./testing";
import { SpokenAnswers } from "./voice";
import type { VoiceService } from "./voice";
import { webmOpus } from "./voice.fixture";

// Os registros escrevem no log; nos testes, só atrapalham a saída.
Logger.overrideLogger(false);

const roomy = () => new RateLimiter(1000, 60_000);

/** Bytes "sorteados" em sequência, para o protocolo de cada registro ser previsível e diferente. */
function counter() {
  let n = 0;
  return (size: number) => Array.from({ length: size }, () => n++ % 256);
}

test("Joinha registrado: o voto fica na API, e o último voto de cada resposta vale", () => {
  const desk = new SupportDesk();
  const feedback = new FeedbackController(desk);
  feedback.feedback({ answerId: "a1", value: "up" });
  assert.equal(desk.vote("a1"), "up");
  feedback.feedback({ answerId: "a1", value: "down" });
  assert.equal(desk.vote("a1"), "down");
  assert.equal(desk.counts().votes, 1);
});

/** As linhas que o registro escreveu no log durante `run`. */
function logLines(run: () => void): string[] {
  const lines: string[] = [];
  const spy = mock.method(Logger.prototype, "log", (message: unknown) => {
    lines.push(String(message));
  });
  try {
    run();
  } finally {
    spy.mock.restore();
  }
  return lines;
}

test("Falar com uma pessoa: o pedido fica registrado com a pergunta, o id da resposta e o protocolo", () => {
  const desk = new SupportDesk(1000, counter(), () => new Date("2026-12-03T12:00:00.000Z"));
  let handoff = { protocol: "", createdAt: "" };
  const lines = logLines(() => {
    handoff = new HandoffController(desk).handoff({ answerId: "a1", question: "Posso resgatar com 20 dias?" });
  });
  assert.equal(handoff.protocol, "LINA-234567");
  assert.equal(handoff.createdAt, "2026-12-03T12:00:00.000Z");
  assert.deepEqual(desk.record("a1"), { handoff, question: "Posso resgatar com 20 dias?" });
  assert.deepEqual(lines, ['handoff LINA-234567 (pedido na tela) "a1": "Posso resgatar com 20 dias?"']);
});

test("registro: o que vem do pedido fica numa linha só do log, escapado, sem forjar outra linha", () => {
  const desk = new SupportDesk(1000, counter());
  const forged = "x\n[Nest] 1 - LOG [Support] handoff LINA-AAAAAA (forjado)\u001b[2K";
  const lines = logLines(() => {
    new FeedbackController(desk).feedback({ answerId: forged, value: "down" });
    desk.handoff({ answerId: forged, question: "linha 1\nlinha 2\u2028\u0085" }, "pedido na tela");
  });
  assert.equal(lines.length, 2);
  for (const line of lines) assert.doesNotMatch(line, /[\n\r\u001b\u0085\u2028]/);
  assert.equal(lines[0], `feedback down: ${quoted(forged)}`);
  assert.match(lines[0], /^feedback down: "x\\n\[Nest\]/);
  assert.match(lines[1], /: "linha 1\\nlinha 2\\u2028\\u0085"$/);
});

test("Pedido repetido: a mesma resposta devolve o mesmo protocolo, sem registrar de novo", () => {
  const desk = new SupportDesk(1000, counter());
  const controller = new HandoffController(desk);
  const first = controller.handoff({ answerId: "a1", question: "Posso resgatar?" });
  const again = controller.handoff({ answerId: "a1", question: "Posso resgatar?" });
  assert.deepEqual(again, first);
  assert.equal(desk.counts().handoffs, 1);
  assert.notEqual(controller.handoff({ answerId: "a2", question: "Posso resgatar?" }).protocol, first.protocol);
});

test("'Não sei' com protocolo: o atendimento registrado pela API volta na resposta", async () => {
  const desk = new SupportDesk();
  const ask = askController({ limiter: roomy(), desk });
  const answer = await ask.ask({ question: "Quanto vou pagar de imposto de renda?" });
  assert.equal(answer.kind, "abstained");
  assert.ok(answer.note);
  assert.ok(answer.handoff && isProtocol(answer.handoff.protocol));
  // "Falar com uma pessoa" na mesma resposta não abre outro atendimento
  assert.deepEqual(new HandoffController(desk).handoff({ answerId: answer.id, question: answer.question }), answer.handoff);
  assert.equal(desk.counts().handoffs, 1);
});

test("'Não sei' com protocolo: sem encaminhamento (data que não existe, data vaga, resposta com fonte), nada é registrado", async () => {
  const desk = new SupportDesk();
  const ask = askController({ limiter: roomy(), desk });
  const invalid = await ask.ask({ question: "Apliquei em 31/02/2026, quando posso pedir o resgate?" });
  assert.equal(invalid.kind, "abstained");
  assert.equal(invalid.note, undefined);
  assert.equal(invalid.handoff, undefined);
  const vague = await ask.ask({ question: "Apliquei mês passado, já posso resgatar?" });
  assert.equal(vague.kind, "abstained");
  assert.equal(vague.handoff, undefined);
  // data de referência no futuro gera aviso (note), e mesmo assim a data que não existe não encaminha
  const future = await ask.ask({ question: "Apliquei em 31/02/2026, quando posso pedir o resgate?", referenceDate: "2099-01-01" });
  assert.ok(future.note);
  assert.equal(future.handoff, undefined);
  const answered = await ask.ask({ question: "Posso pedir o resgate com 20 dias?" });
  assert.equal(answered.kind, "answered");
  assert.equal(answered.handoff, undefined);
  assert.equal(desk.counts().handoffs, 0);
});

test("Protocolo: cada registro tem um protocolo diferente, no formato LINA-XXXXXX", () => {
  const desk = new SupportDesk();
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const { handoff } = desk.handoff({ answerId: `a${i}`, question: "Posso resgatar?" }, "teste");
    assert.ok(isProtocol(handoff.protocol), handoff.protocol);
    seen.add(handoff.protocol);
  }
  assert.equal(seen.size, 200);
});

test("Pedido inválido: joinha e atendimento com corpo torto respondem 400", () => {
  const desk = new SupportDesk();
  const feedback = new FeedbackController(desk);
  const handoff = new HandoffController(desk);
  assert.throws(() => feedback.feedback({ value: "up" }), BadRequestException);
  assert.throws(() => feedback.feedback({ answerId: "a1", value: "talvez" }), BadRequestException);
  assert.throws(() => feedback.feedback("up"), BadRequestException);
  assert.throws(() => handoff.handoff({ answerId: "a1" }), BadRequestException);
  assert.throws(() => handoff.handoff({ answerId: "a1", question: "x".repeat(501) }), BadRequestException);
  assert.throws(() => handoff.handoff({ question: "Posso resgatar?" }), BadRequestException);
  assert.deepEqual(desk.counts(), { votes: 0, handoffs: 0 });
});

test("a memória guarda só os últimos registros: o mais antigo sai", () => {
  const desk = new SupportDesk(3, counter());
  for (const id of ["a1", "a2", "a3", "a4"]) desk.handoff({ answerId: id, question: "Posso resgatar?" }, "teste");
  assert.equal(desk.counts().handoffs, 3);
  // a1 saiu: pedir de novo abre outro registro
  assert.equal(desk.handoff({ answerId: "a1", question: "Posso resgatar?" }, "teste").created, true);
  assert.equal(desk.handoff({ answerId: "a4", question: "Posso resgatar?" }, "teste").created, false);
});

/** O status e o corpo de uma resposta de erro do Nest. */
function failure(run: () => unknown): { status: number; body: unknown } {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof HttpException);
    return { status: error.getStatus(), body: error.getResponse() };
  }
  assert.fail("expected an error");
}

test("De onde vem a voz: sem serviço de voz ligado, as rotas da API respondem 501", () => {
  const voice = new VoiceController();
  assert.deepEqual(failure(() => voice.transcribe("pt", "audio/webm", "2048")), {
    status: HttpStatus.NOT_IMPLEMENTED,
    body: { statusCode: 501, message: NO_VOICE_TEXT },
  });
  assert.equal(failure(() => voice.transcribe("en", "audio/webm;codecs=opus", undefined, "chunked")).status, 501);
  assert.deepEqual(failure(() => voice.speak({ text: "Ainda não.", lang: "pt" })), {
    status: HttpStatus.NOT_IMPLEMENTED,
    body: { statusCode: 501, message: NO_VOICE_TEXT },
  });
});

test("De onde vem a voz: com a chave e sem a voz escolhida, o microfone funciona e o Ouvir responde 501", async () => {
  const heard: string[] = [];
  const half: VoiceService = {
    canSpeak: false,
    speak: () => Promise.reject(new Error("não deve ser chamado")),
    transcribe: (_audio, lang, who) => {
      heard.push(`${lang} ${who}`);
      return Promise.resolve("Posso resgatar?");
    },
  };
  const spoken = new SpokenAnswers();
  spoken.remember("Ainda não.");
  const voice = new VoiceController(undefined, half, spoken);
  assert.deepEqual(failure(() => voice.speak({ text: "Ainda não.", lang: "pt" })), {
    status: HttpStatus.NOT_IMPLEMENTED,
    body: { statusCode: 501, message: NO_VOICE_TEXT },
  });
  const audio = webmOpus(50);
  assert.deepEqual(await voice.transcribe("pt", "audio/webm", String(audio.length), undefined, "198.51.100.7", audio), { text: "Posso resgatar?", lang: "pt" });
  assert.deepEqual(heard, ["pt 198.51.100.7"]);
});

test("De onde vem a voz: o Ouvir leva ao serviço o texto, o idioma e o IP de quem pediu, para o teto por IP", async () => {
  const read: string[] = [];
  const service: VoiceService = {
    canSpeak: true,
    speak: (text, lang, who) => {
      read.push(`${text} ${lang} ${who}`);
      return Promise.resolve(Buffer.from([1, 2, 3]));
    },
    transcribe: () => Promise.reject(new Error("não deve ser chamado")),
  };
  const spoken = new SpokenAnswers();
  spoken.remember("Ainda não.");
  const voice = new VoiceController(undefined, service, spoken);
  await voice.speak({ text: "Ainda não.", lang: "pt" }, "198.51.100.7");
  await voice.speak({ text: "Ainda não.", lang: "en" }, "198.51.100.8");
  assert.deepEqual(read, ["Ainda não. pt 198.51.100.7", "Ainda não. en 198.51.100.8"]);
});

test("De onde vem a voz: pedido sem áudio, idioma desconhecido ou texto vazio responde 400", () => {
  const voice = new VoiceController();
  assert.equal(failure(() => voice.transcribe("pt", undefined, undefined)).status, 400);
  assert.equal(failure(() => voice.transcribe("pt", "audio/webm", "0")).status, 400);
  assert.equal(failure(() => voice.transcribe("pt", "application/json", "20")).status, 400);
  assert.equal(failure(() => voice.transcribe("es", "audio/webm", "2048")).status, 400);
  assert.equal(failure(() => voice.transcribe(undefined, "audio/webm", "2048")).status, 400);
  assert.equal(failure(() => voice.speak({ text: "  ", lang: "pt" })).status, 400);
  assert.equal(failure(() => voice.speak({ text: "Oi", lang: "es" })).status, 400);
  assert.equal(failure(() => voice.speak({ text: "x".repeat(1001), lang: "pt" })).status, 400);
});
