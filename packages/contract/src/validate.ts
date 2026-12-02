import type { AskRequest, CreateItemRequest, SpeakRequest, UpdateItemRequest } from "./types";

/**
 * Validação dos corpos de pedido. Fica no contrato para a API e o exemplo do navegador recusarem as mesmas coisas.
 * Cada função devolve o pedido limpo ou um texto dizendo o que está errado.
 */

export const LIMITS = { title: 120, description: 1000, question: 500, speak: 1000 } as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseCreateItem(body: unknown): CreateItemRequest | string {
  if (!isObject(body)) return "Body must be a JSON object.";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return "title is required.";
  if (title.length > LIMITS.title) return `title must have at most ${LIMITS.title} characters.`;
  if (body.description !== undefined && typeof body.description !== "string") return "description must be text.";
  const description = (body.description ?? "").trim();
  if (description.length > LIMITS.description) return `description must have at most ${LIMITS.description} characters.`;
  return { title, description };
}

export function parseAsk(body: unknown): AskRequest | string {
  if (!isObject(body)) return "Body must be a JSON object.";
  if (typeof body.question !== "string") return "question must be text.";
  const question = body.question.trim();
  if (!question) return "question is required.";
  if (question.length > LIMITS.question) return `question must have at most ${LIMITS.question} characters.`;
  return { question };
}

export function parseSpeak(body: unknown): SpeakRequest | string {
  if (!isObject(body)) return "Body must be a JSON object.";
  if (typeof body.text !== "string") return "text must be text.";
  const text = body.text.trim();
  if (!text) return "text is required.";
  if (text.length > LIMITS.speak) return `text must have at most ${LIMITS.speak} characters.`;
  if (body.lang !== "pt" && body.lang !== "en") return 'lang must be "pt" or "en".';
  return { text, lang: body.lang };
}

export function parseUpdateItem(body: unknown): UpdateItemRequest | string {
  if (!isObject(body)) return "Body must be a JSON object.";
  if (body.status !== "open" && body.status !== "done") return 'status must be "open" or "done".';
  return { status: body.status };
}
