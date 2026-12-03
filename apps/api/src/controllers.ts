import { randomUUID } from "node:crypto";
import { BadRequestException, Body, Controller, Get, Headers, HttpCode, HttpException, HttpStatus, Inject, Ip, Logger, NotFoundException, Optional, Param, Patch, Post, Query } from "@nestjs/common";
import { answerQuestion, exampleDocuments, exampleItems, explainQuestion, parseAsk, parseCreateItem, parseFeedback, parseHandoff, parseSpeak, parseUpdateItem } from "@app/contract";
import type { Answer, ApiError, DocumentSummary, Handoff, Health, Item } from "@app/contract";
import { ITEMS_STORE } from "./items.store";
import type { ItemsStore } from "./items.store";
import { ASK_WINDOW_MS, RateLimiter, askLimitFrom } from "./rate-limit";
import { SUPPORT_DESK, SupportDesk } from "./support";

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

/** As pastas da mesa, na ordem em que aparecem. Só o resumo: o texto dos itens não sai daqui. */
@Controller("documents")
export class DocumentsController {
  @Get()
  list(): DocumentSummary[] {
    return exampleDocuments.map((doc) => ({ ...doc }));
  }
}

/**
 * A pergunta do chat. O motor da API (packages/contract/src/engine/answer.ts: busca BM25, detectores de manipulação
 * e abstenção em documentos divergentes) decide e monta a resposta no formato do contrato, com `citations` e, quando
 * há data, `timeline`. Aqui só entram o id e a hora, e o registro: a recusa grava a categoria (sem a pergunta) e o
 * "não sei" com encaminhamento registra o atendimento (support.ts), cujo protocolo volta na resposta, em `handoff`.
 * Antes de tudo, o limite por IP (rate-limit.ts): passou de ASK_RATE_LIMIT perguntas no minuto, responde 429.
 */
/** Token do limite de POST /ask. Sem ele no módulo, o controller cria o seu, com o limite do ambiente. */
export const ASK_LIMITER = Symbol("ASK_LIMITER");

/** A resposta do 429: frase direta, sem número, porque o front mostra a própria frase no idioma escolhido. */
export const TOO_MANY_TEXT = "Muitas perguntas em pouco tempo. Espere um pouco e pergunte de novo.";

@Controller("ask")
export class AskController {
  private readonly logger = new Logger("Ask");

  constructor(
    @Optional() @Inject(ASK_LIMITER) private readonly limiter: RateLimiter = new RateLimiter(askLimitFrom(process.env.ASK_RATE_LIMIT), ASK_WINDOW_MS),
    @Optional() @Inject(SUPPORT_DESK) private readonly desk: SupportDesk = new SupportDesk(),
  ) {}

  @Post()
  @HttpCode(200)
  ask(@Body() body: unknown, @Ip() ip = "unknown"): Answer {
    const retryAfter = this.limiter.take(ip);
    if (retryAfter > 0) {
      const error: ApiError = { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: TOO_MANY_TEXT, retryAfter };
      throw new HttpException(error, HttpStatus.TOO_MANY_REQUESTS);
    }
    const { question } = valid(parseAsk(body));
    const now = new Date();
    const answer = answerQuestion(question, { id: randomUUID(), now });
    if (answer.kind === "refused") this.logger.warn(`refused: ${explainQuestion(question, now).reason}`);
    if (answer.kind === "abstained") {
      const reason = explainQuestion(question, now).reason;
      // Só o "não sei" que diz que a pergunta foi para uma pessoa (com `note`) registra o atendimento. A data que não
      // existe pede para escrever de novo e fica só no log.
      if (answer.note !== undefined) {
        const motivo = reason === "divergent" ? "documentos divergentes" : "fora dos documentos";
        answer.handoff = this.desk.handoff({ answerId: answer.id, question }, motivo).handoff;
      } else {
        // JSON.stringify deixa a pergunta numa linha só, mesmo com quebra de linha dentro.
        this.logger.log(`abstained (data que não existe): ${JSON.stringify(question)}`);
      }
    }
    return answer;
  }
}

/** O joinha numa resposta. Fica registrado na API (support.ts); responde 204, sem corpo. */
@Controller("feedback")
export class FeedbackController {
  constructor(@Inject(SUPPORT_DESK) private readonly desk: SupportDesk) {}

  @Post()
  @HttpCode(204)
  feedback(@Body() body: unknown): void {
    this.desk.feedback(valid(parseFeedback(body)));
  }
}

/** "Falar com uma pessoa" numa resposta: registra o encaminhamento e devolve o protocolo (o mesmo, se já houver). */
@Controller("handoff")
export class HandoffController {
  constructor(@Inject(SUPPORT_DESK) private readonly desk: SupportDesk) {}

  @Post()
  handoff(@Body() body: unknown): Handoff {
    return this.desk.handoff(valid(parseHandoff(body)), "pedido na tela").handoff;
  }
}

/** A resposta das rotas de voz enquanto nenhum serviço de voz está ligado. */
export const NO_VOICE_TEXT = "No voice service is connected.";

function noVoiceService(): never {
  const error: ApiError = { statusCode: HttpStatus.NOT_IMPLEMENTED, message: NO_VOICE_TEXT };
  throw new HttpException(error, HttpStatus.NOT_IMPLEMENTED);
}

/**
 * VOZ. As rotas do contrato já validam o pedido (400), mas respondem 501 enquanto o time não liga um serviço de voz.
 * A chave desse serviço vai ficar só aqui, na API: o navegador nunca a vê.
 */
@Controller("voice")
export class VoiceController {
  /** Corpo: o áudio da pergunta (audio/webm), com ?lang=pt|en. */
  @Post("transcribe")
  @HttpCode(200)
  transcribe(@Query("lang") lang: unknown, @Headers("content-type") type?: string, @Headers("content-length") length?: string, @Headers("transfer-encoding") chunked?: string): never {
    if (lang !== "pt" && lang !== "en") throw new BadRequestException('lang must be "pt" or "en".');
    const hasAudio = (type ?? "").toLowerCase().startsWith("audio/") && (Number(length) > 0 || Boolean(chunked));
    if (!hasAudio) throw new BadRequestException("Body must be the recorded audio (audio/webm).");
    noVoiceService();
  }

  /** Corpo: SpeakRequest. Com o serviço ligado, a resposta será o áudio (audio/mpeg). */
  @Post("speak")
  @HttpCode(200)
  speak(@Body() body: unknown): never {
    valid(parseSpeak(body));
    noVoiceService();
  }
}

@Controller("items")
export class ItemsController {
  constructor(@Inject(ITEMS_STORE) private readonly store: ItemsStore) {}

  @Get()
  list(): Promise<Item[]> {
    return this.store.list();
  }

  @Post()
  create(@Body() body: unknown): Promise<Item> {
    return this.store.create(valid(parseCreateItem(body)));
  }

  @Patch(":id")
  async update(@Param("id") id: string, @Body() body: unknown): Promise<Item> {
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
