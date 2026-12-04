import { DIVERGENCES, GAPS } from "@app/contract";
import type { Answer, AnswerKind, ExplainReason, InsightCount, InsightGap, Insights } from "@app/contract";

/** Token do painel do compliance no módulo da API. */
export const INSIGHTS = Symbol("INSIGHTS");

/** Quantas respostas entram na contagem. Passou disso, sai a mais antiga: um abuso não enche a memória. */
export const INSIGHTS_WINDOW = 1000;

/** Quantos itens mais próximos dos "não sei" a rota devolve. */
export const NEAREST_TOP = 10;

/** As categorias de recusa (tentativa de manipulação). Recusa com outro motivo conta como "other". */
export const ATTEMPT_CATEGORIES: readonly ExplainReason[] = ["override", "authority", "old-version", "premise"];

/** "Não sei" que só pede para escrever a data de novo: conta no tipo, não como motivo. */
const REWRITE_REASONS: readonly ExplainReason[] = ["invalid-date", "vague-date"];

/** Id de item como "regulamento-v2#7.2": o único formato aceito como item mais próximo. */
const ITEM_REF = /^[a-z0-9-]{1,40}#\d{1,2}(\.\d{1,2}){0,2}$/;

const DIVERGENCE_TOPICS = new Set(DIVERGENCES.map((divergence) => divergence.topic));

/**
 * Uma resposta reduzida ao que o painel conta. Só valores de listas fechadas: nada aqui vem do texto do pedido, e por
 * isso nada dele pode sair na rota.
 */
interface InsightEvent {
  kind: AnswerKind;
  /** Só no "não sei" que não pede para reescrever a data. */
  abstained?: ExplainReason;
  gap?: { id: string; topic: string; basis?: string };
  divergence?: string;
  nearest?: string;
  attempt?: string;
}

/** O que o /ask passa ao painel: a resposta, o motivo do motor e o item mais próximo do "não sei". */
export interface InsightInput {
  answer: Answer;
  reason: ExplainReason;
  nearest?: string;
}

/** Reduz uma resposta ao que o painel conta. */
export function insightEvent({ answer, reason, nearest }: InsightInput): InsightEvent {
  const event: InsightEvent = { kind: answer.kind };
  if (answer.kind === "refused") event.attempt = ATTEMPT_CATEGORIES.includes(reason) ? reason : "other";
  if (answer.kind !== "abstained" || REWRITE_REASONS.includes(reason)) return event;
  event.abstained = reason;
  if (reason === "gap") {
    // o texto da lacuna é fixo (Gap.text): é por ele que se sabe qual lacuna respondeu
    const gap = GAPS.find((candidate) => candidate.text === answer.text);
    if (gap) {
      event.gap = { id: gap.id, topic: gap.topic };
      if (answer.basis) event.gap.basis = `${answer.basis.documentId}#${answer.basis.section}`;
    }
    return event;
  }
  const topic = answer.conflict?.topic;
  if (topic !== undefined && DIVERGENCE_TOPICS.has(topic)) {
    event.divergence = topic;
    return event;
  }
  if (nearest !== undefined && ITEM_REF.test(nearest)) event.nearest = nearest;
  return event;
}

/** Conta as chaves e ordena: a mais frequente primeiro; no empate, a ordem alfabética. */
function counted(keys: (string | undefined)[], limit = Number.POSITIVE_INFINITY): InsightCount[] {
  const counts = new Map<string, number>();
  for (const key of keys) if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit);
}

/**
 * O PAINEL DO COMPLIANCE. Guarda as últimas INSIGHTS_WINDOW respostas do /ask, cada uma reduzida a valores de listas
 * fechadas (tipo, motivo, lacuna, assunto da divergência, item mais próximo, categoria da recusa), e conta na hora da
 * leitura. Nunca guarda a pergunta, o IP, o id da resposta nem o protocolo. Fica na memória: zera quando a API reinicia.
 */
export class ComplianceInsights {
  private readonly events: InsightEvent[] = [];
  private next = 0;
  private readonly since: string;

  constructor(
    private readonly window = INSIGHTS_WINDOW,
    now: () => Date = () => new Date(),
  ) {
    this.since = now().toISOString();
  }

  record(input: InsightInput): void {
    const event = insightEvent(input);
    if (this.events.length < this.window) this.events.push(event);
    else this.events[this.next] = event;
    this.next = (this.next + 1) % this.window;
  }

  snapshot(): Insights {
    const events = this.events;
    const byKind: Record<AnswerKind, number> = { answered: 0, abstained: 0, refused: 0 };
    for (const event of events) byKind[event.kind] += 1;
    const gaps = new Map<string, InsightGap>();
    for (const { gap } of events) {
      if (!gap) continue;
      const key = `${gap.id}|${gap.basis ?? ""}`;
      const known = gaps.get(key);
      if (known) known.count += 1;
      else gaps.set(key, { ...gap, count: 1 });
    }
    return {
      since: this.since,
      window: this.window,
      total: events.length,
      byKind,
      abstainedByReason: counted(events.map((event) => event.abstained)),
      gaps: [...gaps.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)),
      divergences: counted(events.map((event) => event.divergence)),
      nearest: counted(
        events.map((event) => event.nearest),
        NEAREST_TOP,
      ),
      attempts: counted(events.map((event) => event.attempt)),
    };
  }
}
