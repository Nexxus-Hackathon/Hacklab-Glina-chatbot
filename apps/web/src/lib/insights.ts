import type { DocumentSummary, InsightCount, Insights } from "@app/contract";

/** Uma linha da fila do que falta nos documentos. */
export type QueueEntry =
  /** Lacuna declarada: os documentos dizem que não cobrem o assunto. `basis` é o item que declara a falta. */
  | { kind: "gap"; key: string; topic: string; basis?: string; count: number }
  /** Os documentos se contradizem; a chave é o assunto. */
  | { kind: "divergent"; key: string; count: number }
  /** Assunto fora dos documentos; a chave é o item mais próximo que a busca achou. */
  | { kind: "nearest"; key: string; count: number };

const KIND_ORDER: Record<QueueEntry["kind"], number> = { gap: 0, divergent: 1, nearest: 2 };

/**
 * A FILA DO QUE FALTA NOS DOCUMENTOS: lacunas, divergências e itens mais próximos dos "não sei" numa lista só, do mais
 * frequente para o menos. No empate, lacuna antes de divergência antes de item mais próximo (o que o documento já
 * admite que falta vem primeiro), e depois a chave em ordem alfabética.
 */
export function complianceQueue(insights: Insights): QueueEntry[] {
  const entries: QueueEntry[] = [
    ...insights.gaps.map((gap): QueueEntry => ({ kind: "gap", key: gap.id, topic: gap.topic, basis: gap.basis, count: gap.count })),
    ...insights.divergences.map((entry): QueueEntry => ({ kind: "divergent", key: entry.key, count: entry.count })),
    ...insights.nearest.map((entry): QueueEntry => ({ kind: "nearest", key: entry.key, count: entry.count })),
  ];
  return entries
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.key.localeCompare(b.key));
}

/** Um item dos documentos pelo nome: "faq-v1#4.3" vira título "FAQ", versão "v1" e item "4.3". */
export interface ItemName {
  title: string;
  version: string;
  section: string;
}

/**
 * O nome de um item a partir do id ("regulamento-v2#7.2"), com o título e a versão da lista de documentos. Id fora do
 * formato ou de documento que não está na lista devolve null: a tela mostra o id como veio.
 */
export function itemName(ref: string, documents: readonly DocumentSummary[]): ItemName | null {
  const match = /^([a-z0-9-]+)#(\d+(?:\.\d+)*)$/.exec(ref);
  if (!match) return null;
  const doc = documents.find((candidate) => candidate.id === match[1]);
  return doc ? { title: doc.title, version: doc.version, section: match[2] } : null;
}

/** A parte de `count` em `total`, em porcentagem inteira. Sem resposta contada, zero. */
export function share(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0;
}

/** O rótulo de uma chave na língua da tela; chave que a tela não conhece aparece como veio. */
export function labelOf(labels: Readonly<Record<string, string>>, key: string): string {
  return Object.hasOwn(labels, key) ? labels[key] : key;
}

/** Quantas vezes, somando uma lista de contagens. */
export function sumCounts(entries: readonly InsightCount[]): number {
  return entries.reduce((sum, entry) => sum + entry.count, 0);
}
