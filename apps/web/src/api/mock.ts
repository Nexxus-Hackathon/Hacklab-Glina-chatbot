import { PROTOCOL_LENGTH, exampleAnswer, exampleDocumentTexts, exampleDocuments, exampleInsights, parseAsk, parseFeedback, parseHandoff, protocolFrom, readableDocument } from "@app/contract";
import type { Handoff } from "@app/contract";
import type { AppApi } from "./index";

/**
 * EXEMPLO DENTRO DO NAVEGADOR. Responde no formato do contrato sem API nenhuma: dá para fazer a tela inteira
 * antes de a API existir, e a tela continua abrindo se a API cair.
 */

/** Uma espera, para a tela mostrar os estados de carregando e procurando como mostrará com a API de verdade. */
const later = <T>(value: T, ms = 150): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));

/** Quanto a Lina "procura" no exemplo: o bastante para ver as pastas se embaralhando. */
export const MOCK_THINKING_MS = 1300;

/** O atendimento do exemplo: um protocolo por resposta, guardado só nesta aba, como a API guarda na memória dela. */
const handoffs = new Map<string, Handoff>();
function handoffFor(answerId: string): Handoff {
  const known = handoffs.get(answerId);
  if (known) return known;
  const handoff = { protocol: protocolFrom(crypto.getRandomValues(new Uint8Array(PROTOCOL_LENGTH))), createdAt: new Date().toISOString() };
  handoffs.set(answerId, handoff);
  return handoff;
}

export const mockApi: AppApi = {
  getHealth: () => later({ ok: true, data: "memory" }),
  getDocuments: () => later(exampleDocuments.map((doc) => ({ ...doc }))),
  getDocument: async (id) => {
    const doc = exampleDocumentTexts.find((candidate) => candidate.id === id);
    if (!doc) throw new Error("Documento não encontrado.");
    return later(readableDocument(doc));
  },

  ask: async (req) => {
    const parsed = parseAsk(req);
    if (typeof parsed === "string") throw new Error(parsed);
    const answer = exampleAnswer(parsed.question);
    // como a API: o "não sei" que diz que a pergunta foi para uma pessoa já chega com o protocolo
    if (answer.kind === "abstained" && answer.note) answer.handoff = handoffFor(answer.id);
    return later(answer, MOCK_THINKING_MS);
  },

  feedback: async (req) => {
    const parsed = parseFeedback(req);
    if (typeof parsed === "string") throw new Error(parsed);
    await later(undefined);
  },

  handoff: async (req) => {
    const parsed = parseHandoff(req);
    if (typeof parsed === "string") throw new Error(parsed);
    return later(handoffFor(parsed.answerId), 400);
  },

  // o exemplo do painel: contagens inventadas, no formato da API (uma cópia, para a tela não mexer no exemplo)
  getInsights: () => later(structuredClone(exampleInsights)),

  // O exemplo não tem serviço de voz, como a API sem serviço ligado (501): a tela avisa e a leitura usa a voz do navegador.
  transcribe: () => Promise.reject(new Error("No voice service in example mode")),
  speak: () => Promise.reject(new Error("No voice service in example mode")),
};
