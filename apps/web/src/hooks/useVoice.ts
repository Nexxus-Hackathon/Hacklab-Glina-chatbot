import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "@app/contract";
import { VOICE_MODE, api } from "../api";
import { useI18n } from "../i18n";
import { VOICE_SOUND_LEVEL, microphoneProblem, pickVoice, recognitionProblem, sayAloud, shouldStopListening, soundLevel, speechLang, voiceButtons, voiceLangs } from "../lib/voice";
import type { VoiceProblem, VoiceSupport } from "../lib/voice";

/** O reconhecimento de fala do navegador. Não está nos tipos do TypeScript: aqui só o que a tela usa. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/** O que este navegador oferece para a voz. */
export function browserVoiceSupport(): VoiceSupport {
  return {
    recognition: Boolean(recognitionConstructor()),
    synthesis: "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined",
    recorder: Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm"),
  };
}

export interface VoiceInput {
  /** Se o microfone aparece. */
  available: boolean;
  /** Ouvindo (microfone aberto) ou transcrevendo (o áudio foi para a API, no modo api). */
  state: "idle" | "listening" | "transcribing";
  problem: VoiceProblem | null;
  /** Começa a ouvir; tocar de novo para, e o que foi ouvido é enviado. Transcrevendo, não faz nada. */
  toggle(): void;
  /** Para tudo sem enviar nada: o chat do widget fechou, por exemplo. */
  cancel(): void;
  clearProblem(): void;
}

/**
 * O MICROFONE DO CAMPO. No modo browser, o reconhecimento do próprio navegador, que para sozinho no silêncio. No modo
 * api, grava o áudio, para no silêncio (lib/voice.ts) e manda para /api/voice/transcribe. O texto ouvido vai para
 * `onText`.
 */
export function useVoiceInput(onText: (text: string) => void): VoiceInput {
  const lang = voiceLangs(useI18n().lang).listen;
  const [support] = useState(browserVoiceSupport);
  const available = voiceButtons(VOICE_MODE, support).mic;
  const [state, setState] = useState<VoiceInput["state"]>("idle");
  const [problem, setProblem] = useState<VoiceProblem | null>(null);
  // para de ouvir e envia o que ouviu; null enquanto não há o que parar (pedindo permissão, transcrevendo)
  const stopRef = useRef<(() => void) | null>(null);
  // para tudo sem enviar nada
  const cancelRef = useRef<(() => void) | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  });

  const deliver = useCallback((text: string) => {
    const clean = text.trim();
    if (clean) onTextRef.current(clean);
  }, []);

  const listenInBrowser = useCallback(() => {
    const Constructor = recognitionConstructor();
    if (!Constructor) return;
    const recognition = new Constructor();
    recognition.lang = speechLang(lang);
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    let heard = "";
    let cancelled = false;
    recognition.onresult = (event) => {
      heard = Array.from(event.results, (result) => result[0]?.transcript ?? "").join(" ");
    };
    recognition.onerror = (event) => {
      const found = recognitionProblem(event.error);
      if (found && !cancelled) setProblem(found);
    };
    recognition.onend = () => {
      if (cancelled) return;
      stopRef.current = null;
      cancelRef.current = null;
      setState("idle");
      deliver(heard);
    };
    stopRef.current = () => recognition.stop();
    cancelRef.current = () => {
      cancelled = true;
      stopRef.current = null;
      cancelRef.current = null;
      setState("idle");
      recognition.abort();
    };
    setState("listening");
    try {
      recognition.start();
    } catch {
      stopRef.current = null;
      cancelRef.current = null;
      setState("idle");
      setProblem("failed");
    }
  }, [lang, deliver]);

  const listenWithApi = useCallback(async () => {
    // pedindo permissão: tocar de novo (ou fechar o chat) desiste antes de o microfone abrir
    let cancelled = false;
    const giveUp = () => {
      cancelled = true;
      stopRef.current = null;
      cancelRef.current = null;
      setState("idle");
    };
    cancelRef.current = giveUp;
    setState("listening");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      if (cancelled) return;
      cancelRef.current = null;
      setState("idle");
      setProblem(microphoneProblem(error));
      return;
    }
    const release = () => stream.getTracks().forEach((track) => track.stop());
    if (cancelled) {
      release();
      return;
    }

    let recorder: MediaRecorder;
    let context: AudioContext;
    let analyser: AnalyserNode;
    try {
      recorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
      context = new AudioContext();
      analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      context.createMediaStreamSource(stream).connect(analyser);
    } catch {
      release();
      giveUp();
      setProblem("failed");
      return;
    }

    const chunks: Blob[] = [];
    const samples = new Float32Array(analyser.fftSize);
    const startedAt = performance.now();
    let lastSoundAt: number | null = null;
    // por que parou: a pessoa tocou de novo, silêncio depois de falar, nada falado, ou desistiu
    let ending: "tap" | "silence" | "nothing" | "cancel" = "tap";

    const stop = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const now = performance.now();
      if (soundLevel(samples) >= VOICE_SOUND_LEVEL) lastSoundAt = now;
      if (shouldStopListening(startedAt, lastSoundAt, now)) {
        ending = lastSoundAt === null ? "nothing" : "silence";
        stop();
      }
    }, 100);

    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
      window.clearInterval(timer);
      release();
      void context.close();
      stopRef.current = null;
      if (ending === "cancel") return;
      if (ending === "nothing" || !chunks.length) {
        cancelRef.current = null;
        setState("idle");
        return;
      }
      const controller = new AbortController();
      const done = () => {
        if (cancelRef.current === abort) cancelRef.current = null;
        setState("idle");
      };
      const abort = () => {
        controller.abort();
        done();
      };
      cancelRef.current = abort;
      setState("transcribing");
      api
        .transcribe(new Blob(chunks, { type: "audio/webm" }), lang, controller.signal)
        .then((transcript) => {
          // desistiu no meio (sem AbortSignal.any, o pedido não é cortado): o texto não vai
          if (controller.signal.aborted) return;
          if (transcript.text.trim()) deliver(transcript.text);
          else setProblem("failed");
        })
        .catch(() => {
          if (!controller.signal.aborted) setProblem("failed");
        })
        .finally(() => {
          if (!controller.signal.aborted) done();
        });
    };

    stopRef.current = stop;
    cancelRef.current = () => {
      ending = "cancel";
      giveUp();
      stop();
    };
    recorder.start();
  }, [lang, deliver]);

  const toggle = useCallback(() => {
    setProblem(null);
    if (state === "transcribing") return;
    if (state === "listening") {
      // ouvindo: para e envia; ainda pedindo permissão: desiste
      (stopRef.current ?? cancelRef.current)?.();
      return;
    }
    if (VOICE_MODE === "api") void listenWithApi();
    else listenInBrowser();
  }, [state, listenInBrowser, listenWithApi]);

  const cancel = useCallback(() => cancelRef.current?.(), []);
  useEffect(() => () => cancelRef.current?.(), []);

  const clearProblem = useCallback(() => setProblem(null), []);
  return { available, state, problem, toggle, cancel, clearProblem };
}

/** Toca o áudio até o fim. Parar (`signal`) encerra na hora. */
function playAudio(audio: Blob, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(audio);
    const player = new Audio(url);
    const onAbort = () => {
      player.pause();
      done();
      resolve();
    };
    const done = () => {
      URL.revokeObjectURL(url);
      signal.removeEventListener("abort", onAbort);
    };
    player.onended = () => {
      done();
      resolve();
    };
    player.onerror = () => {
      done();
      reject(new Error("Could not play the audio"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    player.play().catch((error: unknown) => {
      done();
      reject(error);
    });
  });
}

/** Lê o texto com a voz do navegador, no idioma da tela. Parar (`signal`) cala na hora. */
function sayInBrowser(text: string, lang: Lang, signal: AbortSignal): Promise<void> {
  if (!("speechSynthesis" in window)) return Promise.reject(new Error("No speech synthesis"));
  const synth = window.speechSynthesis;
  return new Promise((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = speechLang(lang);
    const voice = pickVoice(synth.getVoices(), lang);
    if (voice) utterance.voice = voice;
    utterance.onend = () => resolve();
    utterance.onerror = (event) => (event.error === "interrupted" || event.error === "canceled" ? resolve() : reject(new Error(event.error)));
    signal.addEventListener(
      "abort",
      () => {
        synth.cancel();
        resolve();
      },
      { once: true },
    );
    synth.cancel();
    synth.speak(utterance);
  });
}

export interface Speaker {
  /** Se o "Ouvir" aparece. */
  available: boolean;
  /** A resposta sendo lida agora. */
  speakingId: string | null;
  /** Lê a resposta; tocar de novo na mesma para. */
  toggle(id: string, text: string): void;
  stop(): void;
}

/**
 * O "OUVIR" DAS RESPOSTAS. Uma leitura por vez para a tela inteira: tocar em outra resposta troca a leitura. No modo
 * api, o áudio vem de /api/voice/speak; se a API falhar ou demorar, cai para a voz do navegador. Lê no idioma da
 * resposta, não no da tela (lib/voice.ts).
 */
export function useSpeaker(): Speaker {
  const lang = voiceLangs(useI18n().lang).read;
  const [support] = useState(browserVoiceSupport);
  const available = voiceButtons(VOICE_MODE, support).listen;
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const current = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setSpeakingId(null);
  }, []);

  const toggle = useCallback(
    (id: string, text: string) => {
      const same = speakingId === id;
      stop();
      if (same) return;
      const controller = new AbortController();
      current.current = controller;
      setSpeakingId(id);
      void sayAloud(VOICE_MODE, controller.signal, {
        fromApi: () => api.speak({ text, lang }, controller.signal),
        playBlob: (audio) => playAudio(audio, controller.signal),
        inBrowser: () => sayInBrowser(text, lang, controller.signal),
      }).finally(() => {
        if (current.current !== controller) return;
        current.current = null;
        setSpeakingId(null);
      });
    },
    [speakingId, stop, lang],
  );

  useEffect(() => () => current.current?.abort(), []);
  return { available, speakingId, toggle, stop };
}
