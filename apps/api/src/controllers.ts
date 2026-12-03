import { randomUUID } from "node:crypto";
import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, Inject, Ip, Logger, NotFoundException, Optional, Param, Patch, Post } from "@nestjs/common";
import { answerQuestion, exampleDocuments, exampleItems, explainQuestion, parseAsk, parseCreateItem, parseUpdateItem } from "@app/contract";
import type { Answer, ApiError, DocumentSummary, Health, Item } from "@app/contract";
import { ITEMS_STORE } from "./items.store";
import type { ItemsStore } from "./items.store";
import { ASK_WINDOW_MS, RateLimiter, askLimitFrom } from "./rate-limit";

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
 * há data, `timeline`. Aqui só entram o id e a hora, e o registro: a recusa grava a categoria (sem a pergunta) e a
 * abstenção grava o encaminhamento ao atendimento, com o motivo.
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
      const motivo = reason === "divergent" ? "documentos divergentes" : reason === "invalid-date" ? "data que não existe" : "fora dos documentos";
      // JSON.stringify deixa a pergunta numa linha só, mesmo com quebra de linha dentro.
      this.logger.log(`handoff (${motivo}): ${JSON.stringify(question)}`);
    }
    return answer;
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
