import { createHmac, randomBytes } from "node:crypto";
import { normalize, todayIn } from "@app/contract";
import type { Answer, AnswerOrigin, ExplainReason } from "@app/contract";
import { truncateIp } from "./ip";
import type { SuspiciousPattern } from "./patterns";

/**
 * REGISTRO DE CADA RESPOSTA. Uma linha `{"type":"answer",...}` por resposta de POST /ask: o que foi respondido, de
 * onde veio e quanto demorou, sem a pergunta. A pergunta entra só como HMAC-SHA256 da forma normalizada (sem acento,
 * minúscula, espaços juntados): dá para contar perguntas repetidas sem guardar o que a pessoa escreveu. Com hash puro,
 * pergunta curta seria descoberta por dicionário; com a chave, só quem a tem consegue conferir.
 *
 * A chave vem de LOG_HASH_KEY. Sem ela, cada processo sorteia a sua ao subir: os hashes só se comparam dentro da mesma
 * execução da API.
 */
export interface AnswerRecord {
  type: "answer";
  id: string;
  kind: Answer["kind"];
  /** Quem decidiu a resposta: o motor de regras, a IA conferida pelo código ou o motor de regras no lugar da IA. */
  origin: AnswerOrigin;
  /** O modelo de IA, quando a resposta veio dela. */
  model?: string;
  /** Itens citados, como "regulamento-v2#7.2", o principal primeiro. */
  citations: string[];
  /** A data (AAAA-MM-DD) da vigência e das contas: a pedida, ou hoje em Brasília. */
  referenceDate: string;
  /** A versão da base de documentos que respondeu (SHA-256). */
  baseVersion?: string;
  latencyMs: number;
  /** IP truncado: /24 no IPv4, /48 no IPv6. */
  ip: string;
  /** O motivo da decisão do motor (explainQuestion). */
  reason: ExplainReason;
  /** HMAC-SHA256 (hex) da pergunta normalizada, com a chave do registro. */
  questionHmac: string;
  /** Protocolo do atendimento, quando o "não sei" encaminhou para uma pessoa. */
  handoff?: string;
  /** Padrões suspeitos achados na pergunta. */
  suspicious?: SuspiciousPattern[];
}

/** A forma da pergunta que entra no hash: sem acento, minúscula, sem espaço nas pontas e com os espaços juntados. */
export function normalizedQuestion(question: string): string {
  return normalize(question).trim().replace(/\s+/g, " ");
}

/** A chave do HMAC: LOG_HASH_KEY, ou uma sorteada por processo. */
export function logHashKeyFrom(env: Record<string, string | undefined> = process.env): string {
  const key = env.LOG_HASH_KEY?.trim();
  return key ? key : randomBytes(32).toString("hex");
}

const LOG_HASH_KEY = logHashKeyFrom();

export function questionHmac(question: string, key: string = LOG_HASH_KEY): string {
  return createHmac("sha256", key).update(normalizedQuestion(question), "utf8").digest("hex");
}

export function answerRecord(input: {
  answer: Answer;
  reason: ExplainReason;
  now: Date;
  latencyMs: number;
  ip: string;
  suspicious?: SuspiciousPattern[];
  /** Só para teste; a API usa a chave do processo. */
  hashKey?: string;
}): AnswerRecord {
  const { answer } = input;
  const record: AnswerRecord = {
    type: "answer",
    id: answer.id,
    kind: answer.kind,
    origin: answer.meta?.origin ?? "rule",
    citations: answer.citations.map((c) => `${c.documentId}#${c.section}`),
    referenceDate: answer.meta?.referenceDate ?? todayIn(input.now),
    latencyMs: Math.max(0, Math.round(input.latencyMs * 10) / 10),
    ip: truncateIp(input.ip),
    reason: input.reason,
    questionHmac: questionHmac(answer.question, input.hashKey),
  };
  if (answer.meta?.model !== undefined) record.model = answer.meta.model;
  if (answer.meta?.baseVersion !== undefined) record.baseVersion = answer.meta.baseVersion;
  if (answer.handoff) record.handoff = answer.handoff.protocol;
  if (input.suspicious && input.suspicious.length > 0) record.suspicious = input.suspicious;
  return record;
}
