/**
 * PONTO ÚNICO DE DADOS DO FRONT.
 * As telas só importam `api` daqui. Para trocar exemplo por dado real, basta VITE_API_MODE=http e VITE_API_URL
 * apontando para a API. Nenhum componente muda.
 */
import type { Answer, AskRequest, DocumentSummary, DocumentText, FeedbackRequest, Handoff, HandoffRequest, Health, Insights, Lang, SpeakRequest, Transcript } from "@app/contract";
import { voiceMode } from "../lib/voice";
import type { VoiceMode } from "../lib/voice";
import { httpApi } from "./http";
import { mockApi } from "./mock";

export interface AppApi {
  getHealth(): Promise<Health>;
  /** As pastas da mesa. */
  getDocuments(): Promise<DocumentSummary[]>;
  /** O texto inteiro de um documento, para ler na mesa. */
  getDocument(id: string): Promise<DocumentText>;
  /** Manda a pergunta e devolve a resposta da Lina. */
  ask(req: AskRequest): Promise<Answer>;
  /** O joinha numa resposta. */
  feedback(req: FeedbackRequest): Promise<void>;
  /** "Falar com uma pessoa": registra o encaminhamento e devolve o protocolo. */
  handoff(req: HandoffRequest): Promise<Handoff>;
  /** O painel do compliance: só contagens do que ficou sem resposta e das tentativas de manipulação. */
  getInsights(): Promise<Insights>;
  /** O texto de uma pergunta falada (áudio em webm). Só no modo de voz api. */
  transcribe(audio: Blob, lang: Lang, signal?: AbortSignal): Promise<Transcript>;
  /** O áudio de um texto lido em voz alta (audio/mpeg). Só no modo de voz api. */
  speak(req: SpeakRequest, signal?: AbortSignal): Promise<Blob>;
}

export const API_MODE: "mock" | "http" = import.meta.env.VITE_API_MODE === "http" ? "http" : "mock";
export const api: AppApi = API_MODE === "http" ? httpApi : mockApi;

/** De onde vem a voz: do navegador (padrão), da nossa API, ou desligada. Ver lib/voice.ts. */
export const VOICE_MODE: VoiceMode = voiceMode(import.meta.env.VITE_VOICE_MODE);
