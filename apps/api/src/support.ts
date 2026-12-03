import { randomBytes } from "node:crypto";
import { Logger } from "@nestjs/common";
import { PROTOCOL_LENGTH, protocolFrom } from "@app/contract";
import type { FeedbackRequest, FeedbackValue, Handoff, HandoffRequest } from "@app/contract";

/** Token do registro do atendimento no módulo da API. */
export const SUPPORT_DESK = Symbol("SUPPORT_DESK");

/** Quantos registros de cada tipo ficam na memória. Passou disso, sai o mais antigo: um abuso não enche a memória. */
export const SUPPORT_MAX_RECORDS = 1000;

/**
 * Texto que veio do pedido, pronto para o log: entre aspas, numa linha só, sem caractere de controle. O JSON.stringify
 * escapa quebra de linha e ESC; os de controle C1 e os separadores de linha U+2028 e U+2029 ele deixa passar, então
 * saem escapados aqui. Assim ninguém escreve uma linha falsa no log nem mexe no terminal de quem o lê.
 */
export function quoted(text: string): string {
  return JSON.stringify(text).replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** Um encaminhamento guardado: o que a API devolve, e a pergunta, para o atendimento saber do que se trata. */
interface HandoffRecord {
  handoff: Handoff;
  question: string;
}

/** Mapa que guarda só os últimos `max` registros, na ordem em que chegaram. */
class Recent<V> {
  private readonly map = new Map<string, V>();
  constructor(private readonly max: number) {}

  get(key: string): V | undefined {
    return this.map.get(key);
  }

  set(key: string, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }

  get size(): number {
    return this.map.size;
  }
}

/**
 * O ATENDIMENTO. Registra o joinha de cada resposta e os encaminhamentos a uma pessoa, com o número de protocolo.
 * Fica na memória da API (os últimos SUPPORT_MAX_RECORDS de cada tipo) e numa linha de log por registro: some quando
 * a API reinicia. Um encaminhamento por resposta: pedir de novo devolve o mesmo protocolo.
 */
export class SupportDesk {
  private readonly logger = new Logger("Support");
  private readonly votes: Recent<FeedbackValue>;
  private readonly handoffs: Recent<HandoffRecord>;

  constructor(
    max = SUPPORT_MAX_RECORDS,
    private readonly random: (size: number) => ArrayLike<number> = randomBytes,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.votes = new Recent(max);
    this.handoffs = new Recent(max);
  }

  /** O joinha: o último voto de cada resposta vale. */
  feedback({ answerId, value }: FeedbackRequest): void {
    this.votes.set(answerId, value);
    this.logger.log(`feedback ${value}: ${quoted(answerId)}`);
  }

  vote(answerId: string): FeedbackValue | undefined {
    return this.votes.get(answerId);
  }

  /**
   * Encaminha a pergunta a uma pessoa. `reason` vai para o log ("pedido na tela", "fora dos documentos"...).
   * Devolve o registro e se ele é novo.
   */
  handoff({ answerId, question }: HandoffRequest, reason: string): { handoff: Handoff; created: boolean } {
    const known = this.handoffs.get(answerId);
    if (known) return { handoff: known.handoff, created: false };
    const handoff: Handoff = { protocol: protocolFrom(this.random(PROTOCOL_LENGTH)), createdAt: this.now().toISOString() };
    this.handoffs.set(answerId, { handoff, question });
    // uma linha por registro, com o protocolo, o motivo, a resposta e a pergunta
    this.logger.log(`handoff ${handoff.protocol} (${reason}) ${quoted(answerId)}: ${quoted(question)}`);
    return { handoff, created: true };
  }

  /** O encaminhamento de uma resposta, com a pergunta. */
  record(answerId: string): HandoffRecord | undefined {
    return this.handoffs.get(answerId);
  }

  counts(): { votes: number; handoffs: number } {
    return { votes: this.votes.size, handoffs: this.handoffs.size };
  }
}
