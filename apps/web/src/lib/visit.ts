import type { Answer, Citation, FeedbackValue } from "@app/contract";
import type { Turn } from "../hooks/useConversation";
import type { HandoffState } from "./support";
import type { Place } from "./threads";

/**
 * AS CONVERSAS GUARDADAS NO NAVEGADOR. O que a visita perguntou fica no localStorage e volta ao atualizar a página ou
 * abrir o site outro dia: as perguntas com a resposta inteira, a conversa aberta e a resposta na mesa, o joinha e o
 * protocolo do atendimento. Funções puras: o hook (useConversation.ts) lê ao abrir e grava a cada mudança.
 * O que vem do armazenamento é dado de fora: cada campo é conferido, e o que não bate volta como nada guardado.
 */

/** A chave no localStorage. */
export const VISIT_KEY = "lina.visit";

/** Muda quando o formato guardado muda: o que foi gravado por uma tela antiga é ignorado. */
export const VISIT_VERSION = 1;

/** Conversa com mais de 7 dias some ao abrir o site. */
export const VISIT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** O que fica guardado: o estado da conversa que o hook mantém. */
export interface VisitState {
  turns: Turn[];
  place: Place;
  feedback: Record<string, FeedbackValue>;
  handoffs: Record<string, HandoffState>;
}

/** O envelope gravado: a versão do formato, quando foi gravado e o estado. */
interface StoredVisit {
  version: number;
  savedAt: string;
  state: VisitState;
}

/** O que a tela precisa do armazenamento; o localStorage serve, e os testes passam um de mentira. */
export interface VisitStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === "string";
const isOptionalString = (v: unknown): v is string | undefined => v === undefined || typeof v === "string";

/** Um trecho citado com os campos que a folha desenha. */
function isCitation(v: unknown): v is Citation {
  return isObject(v) && isString(v.documentId) && isString(v.documentTitle) && isString(v.version) && isString(v.validFrom) && isString(v.section) && isString(v.quote);
}

/** Uma resposta com o que a mesa e a conversa precisam para desenhá-la de novo. */
function isAnswer(v: unknown): v is Answer {
  if (!isObject(v)) return false;
  if (!isString(v.id) || !isString(v.question) || !isString(v.text) || !isString(v.createdAt)) return false;
  if (v.kind !== "answered" && v.kind !== "abstained" && v.kind !== "refused") return false;
  if (!Array.isArray(v.citations) || !v.citations.every(isCitation)) return false;
  if (!isOptionalString(v.note)) return false;
  if (v.meta !== undefined && (!isObject(v.meta) || !isString(v.meta.origin) || !isOptionalString(v.meta.baseVersion) || !isOptionalString(v.meta.referenceDate))) return false;
  if (v.handoff !== undefined && (!isObject(v.handoff) || !isString(v.handoff.protocol) || !isString(v.handoff.createdAt))) return false;
  if (v.basis !== undefined && !isCitation(v.basis)) return false;
  if (v.conflict !== undefined && (!isObject(v.conflict) || !isString(v.conflict.topic) || !Array.isArray(v.conflict.sides) || !v.conflict.sides.every(isCitation))) return false;
  return true;
}

/** Uma pergunta guardada. A que estava em busca quando a página fechou volta como erro, com o "Tentar de novo". */
function readTurn(v: unknown): Turn | null {
  if (!isObject(v) || !isString(v.id) || !isString(v.thread) || !isString(v.question)) return null;
  // a pergunta feita no "Tente me enganar" volta marcada: é o que diz o modo da conversa dela
  const base = { id: v.id, thread: v.thread, question: v.question, ...(v.trick === true ? { trick: true } : {}) };
  if (v.status === "pending") return { ...base, status: "error" };
  if (v.status === "error") return { ...base, status: "error", ...(v.limited === true ? { limited: true } : {}) };
  if (v.status !== "done" || !isAnswer(v.answer)) return null;
  return { ...base, status: "done", answer: v.answer };
}

function readFeedback(v: unknown, ids: Set<string>): Record<string, FeedbackValue> | null {
  if (!isObject(v)) return null;
  const out: Record<string, FeedbackValue> = {};
  for (const [id, value] of Object.entries(v)) {
    if (value !== "up" && value !== "down") return null;
    if (ids.has(id)) out[id] = value;
  }
  return out;
}

/** Só o atendimento já avisado, com protocolo, volta: um que estava chamando ou falhou recomeça do zero. */
function readHandoffs(v: unknown, ids: Set<string>): Record<string, HandoffState> | null {
  if (!isObject(v)) return null;
  const out: Record<string, HandoffState> = {};
  for (const [id, value] of Object.entries(v)) {
    if (!isObject(value) || !isString(value.status)) return null;
    if (value.status === "done" && isString(value.protocol) && ids.has(id)) out[id] = { status: "done", protocol: value.protocol };
  }
  return out;
}

/** Lê o que está guardado. Devolve null quando não há nada, o formato não bate ou a conversa é velha demais. */
export function readVisit(raw: string | null, now: Date): VisitState | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(parsed) || parsed.version !== VISIT_VERSION || !isString(parsed.savedAt) || !isObject(parsed.state)) return null;
  const savedAt = Date.parse(parsed.savedAt);
  if (!Number.isFinite(savedAt) || now.getTime() - savedAt > VISIT_MAX_AGE_MS) return null;
  const { state } = parsed;
  if (!Array.isArray(state.turns) || state.turns.length === 0) return null;
  const turns: Turn[] = [];
  for (const item of state.turns) {
    const turn = readTurn(item);
    if (!turn) return null;
    turns.push(turn);
  }
  const ids = new Set(turns.map((turn) => turn.id));
  if (!isObject(state.place) || !isString(state.place.thread)) return null;
  const turn = isString(state.place.turn) && ids.has(state.place.turn) ? state.place.turn : null;
  const feedback = readFeedback(state.feedback, ids);
  const handoffs = readHandoffs(state.handoffs, ids);
  if (!feedback || !handoffs) return null;
  return { turns, place: { thread: state.place.thread, turn }, feedback, handoffs };
}

/** O texto que vai para o armazenamento: só o joinha e o atendimento de perguntas que existem, e só o atendimento avisado. */
export function writeVisit(state: VisitState, now: Date): string {
  const ids = new Set(state.turns.map((turn) => turn.id));
  const feedback = Object.fromEntries(Object.entries(state.feedback).filter(([id]) => ids.has(id)));
  const handoffs = Object.fromEntries(Object.entries(state.handoffs).filter(([id, handoff]) => ids.has(id) && handoff.status === "done"));
  const stored: StoredVisit = { version: VISIT_VERSION, savedAt: now.toISOString(), state: { turns: state.turns, place: state.place, feedback, handoffs } };
  return JSON.stringify(stored);
}

/** O localStorage, se o navegador deixar (modo privado e moldura isolada podem recusar até o acesso). */
export function browserStorage(): VisitStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Lê do armazenamento. Sem armazenamento, ou com ele bloqueado, não há nada guardado. */
export function loadVisit(now: Date, store: VisitStorage | null = browserStorage()): VisitState | null {
  try {
    return readVisit(store?.getItem(VISIT_KEY) ?? null, now);
  } catch {
    return null;
  }
}

/** Grava no armazenamento; sem pergunta nenhuma, apaga. Armazenamento bloqueado ou cheio: a visita segue sem guardar. */
export function saveVisit(state: VisitState, now: Date, store: VisitStorage | null = browserStorage()): void {
  try {
    if (state.turns.length === 0) store?.removeItem(VISIT_KEY);
    else store?.setItem(VISIT_KEY, writeVisit(state, now));
  } catch {
    // sem armazenamento: vale só para esta visita
  }
}

/**
 * Chegou uma resposta de outra versão da base de documentos: as perguntas respondidas com a base antiga saem, porque o
 * trecho grifado pode não existir mais. Fica o que veio da base nova e o que não tem resposta. Sem versão de um dos
 * lados, nada muda.
 */
export function keepBase(turns: Turn[], baseVersion: string | undefined): Turn[] {
  if (baseVersion === undefined) return turns;
  const stale = (turn: Turn) => turn.answer?.meta?.baseVersion !== undefined && turn.answer.meta.baseVersion !== baseVersion;
  return turns.some(stale) ? turns.filter((turn) => !stale(turn)) : turns;
}

/** O maior número depois do prefixo ("t12" → 12): os contadores de id continuam daí, para não repetir id guardado. */
export function highestCounter(ids: string[], prefix: string): number {
  let highest = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isInteger(n) && n > highest) highest = n;
  }
  return highest;
}
