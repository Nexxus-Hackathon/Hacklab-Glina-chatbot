import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { BadRequestException, Body, Controller, Get, Headers, HttpCode, HttpException, HttpStatus, Inject, Ip, Logger, NotFoundException, Optional, Param, Patch, Post, Query, StreamableFile } from "@nestjs/common";
import { exampleDocumentTexts, exampleDocuments, exampleItems, readableDocument, parseAsk, parseCreateItem, parseFeedback, parseHandoff, parseSpeak, parseUpdateItem, spokenText } from "@app/contract";
import type { Answer, ApiError, DocumentSummary, DocumentText, Handoff, Health, Insights, Item, Transcript } from "@app/contract";
import { ASK_ENGINE, AskEngine } from "./ia/engine";
import { ComplianceInsights, INSIGHTS } from "./insights";
import { ITEMS_STORE } from "./items.store";
import type { ItemsStore } from "./items.store";
import { ASK_WINDOW_MS, ROUTE_LIMITS, RateLimiter, RouteLimits, askLimitFrom } from "./rate-limit";
import type { LimitedRoute } from "./rate-limit";
import { answerRecord, questionHmac } from "./security/answer-log";
import { ANSWER_LOG, stdoutSink } from "./security/log";
import type { LogSink } from "./security/log";
import { SECURITY_MONITOR, SecurityMonitor } from "./security/monitor";
import { suspiciousInText } from "./security/patterns";
import { SUPPORT_DESK, SupportDesk } from "./support";
import { SPOKEN_ANSWERS, SpokenAnswers, VOICE_SERVICE, VoiceRejected, VoiceUnavailable } from "./voice";
import type { VoiceService } from "./voice";

/**
 * ROTAS. Cada uma devolve o formato de packages/contract/src/types.ts.
 * Rota nova: primeiro o formato no contrato, depois aqui e em apps/web/src/api (mock.ts e http.ts).
 */

/** Devolve o pedido validado ou responde 400 com o motivo. */
function valid<T>(parsed: T | string): T {
  if (typeof parsed === "string") throw new BadRequestException(parsed);
  return parsed;
}

@Controller("health")
export class HealthController {
  constructor(@Inject(ITEMS_STORE) private readonly store: ItemsStore) {}

  /** O deploy e o CI batem aqui para saber se subiu, e com o banco ou em memória. */
  @Get()
  health(): Health {
    return { ok: true, data: this.store.kind };
  }
}

/**
 * As pastas da mesa, na ordem em que aparecem (só o resumo), e o texto inteiro de uma delas, para a pessoa ler o
 * documento de onde saem as respostas: cabeçalho e itens, sem o que só serve à busca.
 */
@Controller("documents")
export class DocumentsController {
  @Get()
  list(): DocumentSummary[] {
    return exampleDocuments.map((doc) => ({ ...doc }));
  }

  @Get(":id")
  one(@Param("id") id: string): DocumentText {
    const doc = exampleDocumentTexts.find((candidate) => candidate.id === id);
    if (!doc) throw new NotFoundException("Documento não encontrado.");
    return readableDocument(doc);
  }
}

/**
 * A pergunta do chat. O motor (ia/engine.ts) decide e monta a resposta no formato do contrato: o motor de regras
 * (packages/contract/src/engine/answer.ts: busca BM25 nos documentos vigentes na data, detectores de manipulação,
 * contas e divergências) e, com LLM_ENABLED=1, o serviço de IA conferido pelo código. Aqui entram o id, a hora, a
 * latência em `meta.latencyMs` e o registro: a recusa grava a categoria (sem a pergunta) e o "não sei" com
 * encaminhamento registra o atendimento (support.ts), cujo protocolo volta na resposta, em `handoff`.
 * Antes de tudo, o limite por IP (rate-limit.ts): passou de ASK_RATE_LIMIT perguntas no minuto, responde 429.
 * Cada resposta sai numa linha JSON (security/answer-log.ts), sem a pergunta; a recusa também vira evento de
 * segurança (security/monitor.ts). E entra nas contagens do painel do compliance (insights.ts), também sem a pergunta.
 * O texto falado da resposta fica anotado (voice.ts): é só o que o "Ouvir" pode pedir para ler.
 */
/** Token do limite de POST /ask. Sem ele no módulo, o controller cria o seu, com o limite do ambiente. */
export const ASK_LIMITER = Symbol("ASK_LIMITER");

/** A resposta do 429: frase direta, sem número, porque o front mostra a própria frase no idioma escolhido. */
export const TOO_MANY_TEXT = "Muitas perguntas em pouco tempo. Espere um pouco e pergunte de novo.";

/** O 429 das outras rotas: o mesmo formato, com uma frase que não fala em pergunta. */
export const TOO_MANY_REQUESTS_TEXT = "Muitos pedidos em pouco tempo. Espere um pouco e tente de novo.";

/** Responde 429 no formato do contrato, com `retryAfter` em segundos. */
function tooMany(retryAfter: number, message: string): never {
  const error: ApiError = { statusCode: HttpStatus.TOO_MANY_REQUESTS, message, retryAfter };
  throw new HttpException(error, HttpStatus.TOO_MANY_REQUESTS);
}

/** Passa pelo limite da rota ou responde 429. */
function limited(limits: RouteLimits, route: LimitedRoute, ip: string): void {
  const retryAfter = limits.take(route, ip);
  if (retryAfter > 0) tooMany(retryAfter, TOO_MANY_REQUESTS_TEXT);
}

@Controller("ask")
export class AskController {
  private readonly logger = new Logger("Ask");

  constructor(
    @Optional() @Inject(ASK_LIMITER) private readonly limiter: RateLimiter = new RateLimiter(askLimitFrom(process.env.ASK_RATE_LIMIT), ASK_WINDOW_MS),
    @Optional() @Inject(SUPPORT_DESK) private readonly desk: SupportDesk = new SupportDesk(),
    @Optional() @Inject(SECURITY_MONITOR) private readonly monitor?: SecurityMonitor,
    @Optional() @Inject(ANSWER_LOG) private readonly answerLog: LogSink = stdoutSink,
    @Optional() @Inject(ASK_ENGINE) private readonly engine: AskEngine = AskEngine.fromEnv(),
    @Optional() @Inject(INSIGHTS) private readonly insights: ComplianceInsights = new ComplianceInsights(),
    @Optional() @Inject(SPOKEN_ANSWERS) private readonly spoken: SpokenAnswers = new SpokenAnswers(),
  ) {}

  @Post()
  @HttpCode(200)
  async ask(@Body() body: unknown, @Ip() ip = "unknown"): Promise<Answer> {
    // o orçamento de tempo da IA conta daqui, da chegada do pedido
    const started = performance.now();
    const retryAfter = this.limiter.take(ip);
    if (retryAfter > 0) tooMany(retryAfter, TOO_MANY_TEXT);
    const { question, referenceDate } = valid(parseAsk(body));
    const now = new Date();
    const { answer, reason, ia, nearest } = await this.engine.answer(question, { id: randomUUID(), now, referenceDate, startedAt: started });
    // sem a pergunta e sem texto da IA: só por que ela não respondeu
    if (ia?.fallback !== undefined) this.logger.warn(`ia fallback: ${ia.fallback} (chamadas=${ia.calls} recusadas=${ia.rejected})`);
    // sinal, não decisão: a IA escolheu um item que a busca da própria API não põe entre os 20 primeiros
    if (ia?.outsideBm25Top) this.logger.warn(`ia: item principal fora do top 20 do BM25 (resposta ${answer.id})`);
    if (answer.kind === "refused") {
      this.logger.warn(`refused: ${reason}`);
      this.monitor?.record({ event: "refused", method: "POST", path: "/api/ask", reason }, ip);
    }
    if (answer.kind === "abstained") {
      // O "não sei" vai para uma pessoa e registra o atendimento. A data que não existe e a data vaga pedem para
      // escrever de novo e ficam só no log.
      if (reason !== "invalid-date" && reason !== "vague-date") {
        const motivo = reason === "divergent" ? "documentos divergentes" : reason === "gap" ? "regra ausente na base" : "fora dos documentos";
        answer.handoff = this.desk.handoff({ answerId: answer.id, question }, motivo).handoff;
      } else {
        // sem a pergunta em texto: o motivo e o mesmo HMAC da linha da resposta
        const label = reason === "invalid-date" ? "data que não existe" : "data vaga";
        this.logger.log(`abstained (${label}): reason=${reason} questionHmac=${questionHmac(question)}`);
      }
    }
    const latencyMs = performance.now() - started;
    answer.meta = { ...(answer.meta ?? { origin: "rule" }), latencyMs: Math.round(latencyMs) };
    this.spoken.remember(spokenText(answer));
    const suspicious = suspiciousInText(question);
    this.answerLog({ ...answerRecord({ answer, reason, now, latencyMs, ip, suspicious }) });
    // a contagem é sinal para o painel: se ela falhar, a resposta sai do mesmo jeito
    try {
      this.insights.record({ answer, reason, nearest });
    } catch (error) {
      this.logger.error(`insights: ${error instanceof Error ? error.name : "error"}`);
    }
    return answer;
  }
}

/** O joinha numa resposta. Fica registrado na API (support.ts); responde 204, sem corpo. */
@Controller("feedback")
export class FeedbackController {
  constructor(
    @Inject(SUPPORT_DESK) private readonly desk: SupportDesk,
    @Optional() @Inject(ROUTE_LIMITS) private readonly limits: RouteLimits = new RouteLimits(),
  ) {}

  @Post()
  @HttpCode(204)
  feedback(@Body() body: unknown, @Ip() ip = "unknown"): void {
    limited(this.limits, "feedback", ip);
    this.desk.feedback(valid(parseFeedback(body)));
  }
}

/** "Falar com uma pessoa" numa resposta: registra o encaminhamento e devolve o protocolo (o mesmo, se já houver). */
@Controller("handoff")
export class HandoffController {
  constructor(
    @Inject(SUPPORT_DESK) private readonly desk: SupportDesk,
    @Optional() @Inject(ROUTE_LIMITS) private readonly limits: RouteLimits = new RouteLimits(),
  ) {}

  @Post()
  handoff(@Body() body: unknown, @Ip() ip = "unknown"): Handoff {
    limited(this.limits, "handoff", ip);
    return this.desk.handoff(valid(parseHandoff(body)), "pedido na tela").handoff;
  }
}

/**
 * O PAINEL DO COMPLIANCE. Só contagens das últimas respostas do /ask (insights.ts): por tipo, os "não sei" por motivo,
 * por lacuna (com o item que declara a falta), por assunto de divergência e pelo item mais próximo, e as tentativas de
 * manipulação por categoria. Nunca a pergunta nem o IP: a demo é pública. Tem limite por IP (INSIGHTS_RATE_LIMIT).
 */
@Controller("insights")
export class InsightsController {
  constructor(
    @Inject(INSIGHTS) private readonly insights: ComplianceInsights,
    @Optional() @Inject(ROUTE_LIMITS) private readonly limits: RouteLimits = new RouteLimits(),
  ) {}

  @Get()
  read(@Ip() ip = "unknown"): Insights {
    limited(this.limits, "insights", ip);
    return this.insights.snapshot();
  }
}

/** A resposta das rotas de voz enquanto nenhum serviço de voz está ligado. */
export const NO_VOICE_TEXT = "No voice service is connected.";

/** A resposta das rotas de voz quando o serviço falha, demora ou o teto do dia acabou. */
export const VOICE_DOWN_TEXT = "The voice service is not answering now.";

/** A resposta de /voice/speak a um texto que não é de nenhuma resposta dada por esta API. */
export const NOT_AN_ANSWER_TEXT = "Only an answer given by this API can be read aloud.";

function noVoiceService(): never {
  const error: ApiError = { statusCode: HttpStatus.NOT_IMPLEMENTED, message: NO_VOICE_TEXT };
  throw new HttpException(error, HttpStatus.NOT_IMPLEMENTED);
}

/** A resposta de /voice/transcribe a um áudio que não é a gravação da tela (WebM com Opus, até 35 s). */
export const NOT_A_RECORDING_TEXT = "Body must be a recording of up to 35 seconds (audio/webm with Opus).";

/**
 * Falha do serviço de voz vira 503 no formato do contrato, e áudio que não é a gravação da tela, 400; qualquer outro
 * erro segue como está.
 */
function voiceDown(error: unknown): never {
  if (error instanceof VoiceRejected) throw new BadRequestException(NOT_A_RECORDING_TEXT);
  if (!(error instanceof VoiceUnavailable)) throw error;
  const down: ApiError = { statusCode: HttpStatus.SERVICE_UNAVAILABLE, message: VOICE_DOWN_TEXT };
  throw new HttpException(down, HttpStatus.SERVICE_UNAVAILABLE);
}

/**
 * VOZ. As rotas validam o pedido (400) e chamam o serviço de voz (voice.ts), cuja chave fica só aqui, na API: o
 * navegador nunca a vê. Sem serviço ligado (sem ELEVENLABS_API_KEY), respondem 501; com o serviço fora do ar, lento
 * ou com o teto do dia esgotado, 503, e o "Ouvir" da tela cai para a voz do navegador. O /voice/speak só lê o texto de
 * uma resposta que o /ask deu (as últimas, anotadas em SpokenAnswers): texto de fora recebe 400.
 */
@Controller("voice")
export class VoiceController {
  constructor(
    @Optional() @Inject(ROUTE_LIMITS) private readonly limits: RouteLimits = new RouteLimits(),
    @Optional() @Inject(VOICE_SERVICE) private readonly voice: VoiceService | null = null,
    @Optional() @Inject(SPOKEN_ANSWERS) private readonly spoken: SpokenAnswers = new SpokenAnswers(),
  ) {}

  /** Corpo: o áudio da pergunta (audio/webm), com ?lang=pt|en. Responde o que foi dito. */
  @Post("transcribe")
  @HttpCode(200)
  transcribe(
    @Query("lang") lang: unknown,
    @Headers("content-type") type?: string,
    @Headers("content-length") length?: string,
    @Headers("transfer-encoding") chunked?: string,
    @Ip() ip = "unknown",
    @Body() audio?: unknown,
  ): Promise<Transcript> {
    limited(this.limits, "voice", ip);
    if (lang !== "pt" && lang !== "en") throw new BadRequestException('lang must be "pt" or "en".');
    const hasAudio = (type ?? "").toLowerCase().startsWith("audio/webm") && (Number(length) > 0 || Boolean(chunked));
    if (!hasAudio) throw new BadRequestException("Body must be the recorded audio (audio/webm).");
    if (!this.voice) noVoiceService();
    // o corpo chega inteiro, em bytes, pelo leitor de áudio ligado em configureApp
    if (!Buffer.isBuffer(audio) || audio.length === 0) throw new BadRequestException("Body must be the recorded audio (audio/webm).");
    return this.voice.transcribe(audio, lang, ip).then((text) => ({ text, lang }), voiceDown);
  }

  /** Corpo: SpeakRequest. Responde o áudio do texto (audio/mpeg). */
  @Post("speak")
  @HttpCode(200)
  speak(@Body() body: unknown, @Ip() ip = "unknown"): Promise<StreamableFile> {
    limited(this.limits, "voice", ip);
    const { text, lang } = valid(parseSpeak(body));
    if (!this.voice?.canSpeak) noVoiceService();
    if (!this.spoken.has(text)) throw new BadRequestException(NOT_AN_ANSWER_TEXT);
    return this.voice.speak(text, lang, ip).then((audio) => new StreamableFile(audio, { type: "audio/mpeg", length: audio.length }), voiceDown);
  }
}

@Controller("items")
export class ItemsController {
  constructor(
    @Inject(ITEMS_STORE) private readonly store: ItemsStore,
    @Optional() @Inject(ROUTE_LIMITS) private readonly limits: RouteLimits = new RouteLimits(),
  ) {}

  @Get()
  list(): Promise<Item[]> {
    return this.store.list();
  }

  @Post()
  create(@Body() body: unknown, @Ip() ip = "unknown"): Promise<Item> {
    limited(this.limits, "items", ip);
    return this.store.create(valid(parseCreateItem(body)));
  }

  @Patch(":id")
  async update(@Param("id") id: string, @Body() body: unknown, @Ip() ip = "unknown"): Promise<Item> {
    limited(this.limits, "items", ip);
    const item = await this.store.setStatus(id, valid(parseUpdateItem(body)).status);
    if (!item) throw new NotFoundException(`Item ${id} not found.`);
    return item;
  }
}

/**
 * ROTAS DE DEMO. Deixam o ambiente no estado em que o roteiro da apresentação começa, com um pedido só.
 * DEV_ROUTES=0 desliga (respondem 404).
 */
@Controller("dev")
export class DevController {
  constructor(@Inject(ITEMS_STORE) private readonly store: ItemsStore) {}

  private guard(): void {
    if (process.env.DEV_ROUTES === "0") throw new NotFoundException();
  }

  /** Grava os dados de exemplo que faltam. Pode rodar várias vezes. */
  @Post("seed")
  @HttpCode(200)
  async seed(): Promise<{ added: number }> {
    this.guard();
    return { added: await this.store.seed(exampleItems) };
  }

  /** Apaga tudo e volta aos dados de exemplo: rode antes de cada ensaio e antes da demo. */
  @Post("reset")
  @HttpCode(200)
  async reset(): Promise<{ items: number }> {
    this.guard();
    await this.store.reset(exampleItems);
    return { items: exampleItems.length };
  }
}
