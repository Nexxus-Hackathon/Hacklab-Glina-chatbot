import { LIMITS } from "@app/contract";
import type { Lang } from "@app/contract";

/**
 * A VOZ. Funções puras: de onde vem a voz, que botões aparecem, como escolher a voz do navegador, quando parar de
 * ouvir e o que fazer quando o serviço de voz falha. Os hooks (hooks/useVoice.ts) só ligam isso ao navegador.
 */

/**
 * De onde vem a voz (VITE_VOICE_MODE):
 * - browser, o padrão: o reconhecimento e a leitura do próprio navegador;
 * - api: as rotas /api/voice/transcribe e /api/voice/speak, que chamam o serviço de voz com a chave guardada no servidor;
 * - off: sem botões de voz.
 */
export type VoiceMode = "browser" | "api" | "off";

export function voiceMode(raw: string | undefined): VoiceMode {
  const value = raw?.trim().toLowerCase();
  return value === "api" || value === "off" ? value : "browser";
}

/** O que o navegador oferece: reconhecimento de fala, leitura em voz alta e gravação de áudio em webm. */
export interface VoiceSupport {
  recognition: boolean;
  synthesis: boolean;
  recorder: boolean;
}

/**
 * Que botões aparecem: o microfone no campo e o "Ouvir" em cada resposta. Sem como ouvir, o microfone some. No modo
 * api o "Ouvir" aparece mesmo sem a voz do navegador, porque o áudio vem do servidor.
 */
export function voiceButtons(mode: VoiceMode, support: VoiceSupport): { mic: boolean; listen: boolean } {
  if (mode === "off") return { mic: false, listen: false };
  if (mode === "api") return { mic: support.recorder, listen: true };
  return { mic: support.recognition, listen: support.synthesis };
}

/** O código de idioma da voz para pt e en. */
export function speechLang(lang: Lang): "pt-BR" | "en-US" {
  return lang === "pt" ? "pt-BR" : "en-US";
}

/**
 * Em que idioma o microfone ouve e o "Ouvir" lê. O microfone segue a tela: é a pessoa que fala. O "Ouvir" segue o
 * texto da resposta, que hoje só existe em português (os documentos são em português): lido com voz inglesa, ficaria
 * incompreensível.
 */
export const ANSWER_LANG: Lang = "pt";
export function voiceLangs(screen: Lang): { listen: Lang; read: Lang } {
  return { listen: screen, read: ANSWER_LANG };
}

/** O que o "Ouvir" lê: o texto da resposta e a observação, se houver, até o limite do serviço de voz. */
export function spokenText(answer: { text: string; note?: string }): string {
  const text = [answer.text, answer.note].filter(Boolean).join(" ").trim();
  if (text.length <= LIMITS.speak) return text;
  const cut = text.slice(0, LIMITS.speak);
  const space = cut.lastIndexOf(" ");
  return space > LIMITS.speak / 2 ? cut.slice(0, space) : cut;
}

/** Uma voz instalada no navegador, só com o que importa para escolher. */
export interface VoiceOption {
  lang: string;
  name: string;
}

/** A voz do navegador para o idioma: a do país exato (pt-BR), senão outra da mesma língua (pt-PT), senão nenhuma. */
export function pickVoice<T extends VoiceOption>(voices: T[], lang: Lang): T | undefined {
  const want = speechLang(lang).toLowerCase();
  const norm = (v: VoiceOption) => v.lang.replace("_", "-").toLowerCase();
  return voices.find((v) => norm(v) === want) ?? voices.find((v) => norm(v).startsWith(`${lang}-`) || norm(v) === lang);
}

/** Por que parou de ouvir com aviso: sem permissão do microfone, ou outra falha. Silêncio não tem aviso. */
export type VoiceProblem = "denied" | "failed";

/** O erro do reconhecimento do navegador (SpeechRecognitionErrorEvent.error) em aviso para a pessoa. */
export function recognitionProblem(error: string): VoiceProblem | null {
  if (error === "not-allowed" || error === "service-not-allowed") return "denied";
  if (error === "no-speech" || error === "aborted") return null;
  return "failed";
}

/** O erro de abrir o microfone (getUserMedia) em aviso para a pessoa. */
export function microphoneProblem(error: unknown): VoiceProblem {
  const name = typeof error === "object" && error !== null ? (error as { name?: unknown }).name : undefined;
  return name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError" ? "denied" : "failed";
}

/** Volume a partir do qual conta como fala, na escala de 0 a 1 do microfone. */
export const VOICE_SOUND_LEVEL = 0.02;
/** Silêncio depois de falar que encerra a escuta. */
export const VOICE_SILENCE_MS = 1500;
/** Sem falar nada desde o começo, a escuta para sozinha. */
export const VOICE_NO_SPEECH_MS = 6000;
/** Escuta mais longa possível: a pergunta tem no máximo 500 caracteres. */
export const VOICE_MAX_MS = 30_000;

/** Volume de um trecho do microfone (média quadrática das amostras, de -1 a 1). */
export function soundLevel(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/**
 * Se a escuta gravada (modo api) deve parar: silêncio depois de falar, nada falado desde o começo, ou tempo demais.
 * `lastSoundAt` é null enquanto ninguém falou.
 */
export function shouldStopListening(startedAt: number, lastSoundAt: number | null, now: number): boolean {
  if (now - startedAt >= VOICE_MAX_MS) return true;
  if (lastSoundAt === null) return now - startedAt >= VOICE_NO_SPEECH_MS;
  return now - lastSoundAt >= VOICE_SILENCE_MS;
}

/** As três formas de tocar uma resposta. Cada uma termina quando o áudio acaba e falha se não conseguir tocar. */
export interface SayAloudIO {
  /** Pede o áudio à nossa API (modo api). */
  fromApi(): Promise<Blob>;
  playBlob(audio: Blob): Promise<void>;
  /** Lê com a voz do navegador. */
  inBrowser(): Promise<void>;
}

/**
 * Lê uma resposta em voz alta. No modo api, pede o áudio à API; se ela falhar ou demorar, cai para a voz do navegador.
 * Parar (`signal`) no meio não cai para nada. Devolve por onde a resposta foi lida.
 */
export async function sayAloud(mode: VoiceMode, signal: AbortSignal, io: SayAloudIO): Promise<"api" | "browser" | "stopped" | "failed"> {
  if (mode === "off") return "failed";
  if (mode === "api") {
    try {
      const audio = await io.fromApi();
      if (signal.aborted) return "stopped";
      await io.playBlob(audio);
      return signal.aborted ? "stopped" : "api";
    } catch {
      if (signal.aborted) return "stopped";
    }
  }
  try {
    await io.inBrowser();
    return signal.aborted ? "stopped" : "browser";
  } catch {
    return signal.aborted ? "stopped" : "failed";
  }
}
