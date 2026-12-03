import { createHash } from "node:crypto";
import { normalize, todayIn } from "@app/contract";
import type { Answer, ExplainReason } from "@app/contract";
import { truncateIp } from "./ip";
import type { SuspiciousPattern } from "./patterns";

/**
 * REGISTRO DE CADA RESPOSTA. Uma linha `{"type":"answer",...}` por resposta de POST /ask: o que foi respondido, de
 * onde veio e quanto demorou, sem a pergunta. A pergunta entra só como sha256 da forma normalizada (sem acento,
 * minúscula, espaços juntados): dá para contar perguntas repetidas sem guardar o que a pessoa escreveu.
 */
export interface AnswerRecord {
  type: "answer";
  id: string;
  kind: Answer["kind"];
  /** Quem decidiu a resposta. Por enquanto só a regra fechada do motor ("rule"). */
  origin: "rule";
  /** Itens citados, como "regulamento-v2#7.2", o principal primeiro. */
  citations: string[];
  /** A data (AAAA-MM-DD, horário de Brasília) que o motor usou como hoje. */
  referenceDate: string;
  latencyMs: number;
  /** IP truncado: /24 no IPv4, /48 no IPv6. */
  ip: string;
  /** O motivo da decisão do motor (explainQuestion). */
  reason: ExplainReason;
  questionSha256: string;
  /** Protocolo do atendimento, quando o "não sei" encaminhou para uma pessoa. */
  handoff?: string;
  /** Padrões suspeitos achados na pergunta. */
  suspicious?: SuspiciousPattern[];
}

/** A forma da pergunta que entra no hash: sem acento, minúscula, sem espaço nas pontas e com os espaços juntados. */
export function normalizedQuestion(question: string): string {
  return normalize(question).trim().replace(/\s+/g, " ");
}

export function questionHash(question: string): string {
  return createHash("sha256").update(normalizedQuestion(question), "utf8").digest("hex");
}

export function answerRecord(input: {
  answer: Answer;
  reason: ExplainReason;
  now: Date;
  latencyMs: number;
  ip: string;
  suspicious?: SuspiciousPattern[];
}): AnswerRecord {
  const { answer } = input;
  const record: AnswerRecord = {
    type: "answer",
    id: answer.id,
    kind: answer.kind,
    origin: "rule",
    citations: answer.citations.map((c) => `${c.documentId}#${c.section}`),
    referenceDate: todayIn(input.now),
    latencyMs: Math.max(0, Math.round(input.latencyMs * 10) / 10),
    ip: truncateIp(input.ip),
    reason: input.reason,
    questionSha256: questionHash(answer.question),
  };
  if (answer.handoff) record.handoff = answer.handoff.protocol;
  if (input.suspicious && input.suspicious.length > 0) record.suspicious = input.suspicious;
  return record;
}
