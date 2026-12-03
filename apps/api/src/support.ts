import { randomBytes } from "node:crypto";
import { Logger } from "@nestjs/common";
import { PROTOCOL_LENGTH, protocolFrom } from "@app/contract";
import type { FeedbackRequest, FeedbackValue, Handoff, HandoffRequest } from "@app/contract";

/** Token do registro do atendimento no módulo da API. */
export const SUPPORT_DESK = Symbol("SUPPORT_DESK");

/** Quantos registros de cada tipo ficam na memória. Passou disso, sai o mais antigo: um abuso não enche a memória. */
export const SUPPORT_MAX_RECORDS = 1000;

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
  private readonly handoffs: Recent<Handoff>;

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
    this.logger.log(`feedback ${value}: ${answerId}`);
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
    if (known) return { handoff: known, created: false };
    const handoff: Handoff = { protocol: protocolFrom(this.random(PROTOCOL_LENGTH)), createdAt: this.now().toISOString() };
    this.handoffs.set(answerId, handoff);
    // JSON.stringify deixa a pergunta numa linha só, mesmo com quebra de linha dentro.
    this.logger.log(`handoff ${handoff.protocol} (${reason}): ${JSON.stringify(question)}`);
    return { handoff, created: true };
  }

  counts(): { votes: number; handoffs: number } {
    return { votes: this.votes.size, handoffs: this.handoffs.size };
  }
}
