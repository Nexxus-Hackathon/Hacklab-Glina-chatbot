import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "@app/contract";
import { VOICE_MODE, api } from "../api";
import { useI18n } from "../i18n";
import { VOICE_SOUND_LEVEL, microphoneProblem, pickVoice, recognitionProblem, sayAloud, shouldStopListening, soundLevel, speechLang, voiceButtons } from "../lib/voice";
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
  /** Microfone aberto, ou o áudio indo para a API transcrever. */
  listening: boolean;
  problem: VoiceProblem | null;
  /** Começa a ouvir; tocar de novo para (e o que foi ouvido é enviado). */
  toggle(): void;
  clearProblem(): void;
}

/**
 * O MICROFONE DO CAMPO. No modo browser, o reconhecimento do próprio navegador, que para sozinho no silêncio. No modo
 * api, grava o áudio, para no silêncio (lib/voice.ts) e manda para /api/voice/transcribe. O texto ouvido vai para
 * `onText`.
 */
export function useVoiceInput(onText: (text: string) => void): VoiceInput {
  const { lang } = useI18n();
  const [support] = useState(browserVoiceSupport);
  const available = voiceButtons(VOICE_MODE, support).mic;
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<VoiceProblem | null>(null);
  // para de ouvir e envia o que ouviu
  const stopRef = useRef<(() => void) | null>(null);
  // para tudo sem enviar nada (sair da tela, ou desistir enquanto a API transcreve)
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
      stopRef.current = null;
      cancelRef.current = null;
      setListening(false);
      if (!cancelled) deliver(heard);
    };
    stopRef.current = () => recognition.stop();
    cancelRef.current = () => {
      cancelled = true;
      recognition.abort();
    };
    setListening(true);
    try {
      recognition.start();
    } catch {
      stopRef.current = null;
      cancelRef.current = null;
      setListening(false);
      setProblem("failed");
    }
  }, [lang, deliver]);

  const listenWithApi = useCallback(async () => {
    setListening(true);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      setListening(false);
      setProblem(microphoneProblem(error));
      return;
    }

    const recorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
    const chunks: Blob[] = [];
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const startedAt = performance.now();
    let lastSoundAt: number | null = null;
    // por que parou: a pessoa tocou de novo, silêncio depois de falar, nada falado, ou saiu da tela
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
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
      stopRef.current = null;
      cancelRef.current = null;
      if (ending === "cancel" || ending === "nothing" || !chunks.length) {
        setListening(false);
        return;
      }
      const controller = new AbortController();
      cancelRef.current = () => controller.abort();
      api
        .transcribe(new Blob(chunks, { type: "audio/webm" }), lang, controller.signal)
        .then((transcript) => (transcript.text.trim() ? deliver(transcript.text) : setProblem("failed")))
        .catch(() => {
          if (!controller.signal.aborted) setProblem("failed");
        })
        .finally(() => {
          cancelRef.current = null;
          setListening(false);
        });
    };

    stopRef.current = stop;
    cancelRef.current = () => {
      ending = "cancel";
      stop();
    };
    recorder.start();
  }, [lang, deliver]);

  const toggle = useCallback(() => {
    setProblem(null);
    if (listening) {
      // ouvindo: para e envia; transcrevendo: desiste
      (stopRef.current ?? cancelRef.current)?.();
      return;
    }
    if (VOICE_MODE === "api") void listenWithApi();
    else listenInBrowser();
  }, [listening, listenInBrowser, listenWithApi]);

  useEffect(() => () => cancelRef.current?.(), []);

  const clearProblem = useCallback(() => setProblem(null), []);
  return { available, listening, problem, toggle, clearProblem };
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
 * api, o áudio vem de /api/voice/speak; se a API falhar ou demorar, cai para a voz do navegador.
 */
export function useSpeaker(): Speaker {
  const { lang } = useI18n();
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
