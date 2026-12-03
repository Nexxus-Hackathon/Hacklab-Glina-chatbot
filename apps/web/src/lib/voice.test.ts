import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIMITS } from "@app/contract";
import {
  VOICE_MAX_MS,
  VOICE_NO_SPEECH_MS,
  VOICE_SILENCE_MS,
  microphoneProblem,
  pickVoice,
  recognitionProblem,
  sayAloud,
  shouldStopListening,
  soundLevel,
  speechLang,
  spokenText,
  voiceButtons,
  voiceLangs,
  voiceMode,
} from "./voice";
import type { SayAloudIO } from "./voice";

const full = { recognition: true, synthesis: true, recorder: true };
const none = { recognition: false, synthesis: false, recorder: false };

/** Um jeito de tocar que registra o que foi chamado; cada parte pode falhar. */
function fakeIO(fail: { api?: boolean; play?: boolean; browser?: boolean } = {}) {
  const calls: string[] = [];
  const io: SayAloudIO = {
    fromApi: async () => {
      calls.push("api");
      if (fail.api) throw new Error("API did not answer /voice/speak within 15 s");
      return new Blob(["mp3"], { type: "audio/mpeg" });
    },
    playBlob: async () => {
      calls.push("play");
      if (fail.play) throw new Error("audio failed");
    },
    inBrowser: async () => {
      calls.push("browser");
      if (fail.browser) throw new Error("no voice");
    },
  };
  return { io, calls };
}

describe("voz", () => {
  it("Falar a pergunta: tocar de novo ou ficar em silêncio para de ouvir", () => {
    const start = 1000;
    // falou e ficou quieto por 1,5 s
    expect(shouldStopListening(start, start + 2000, start + 2000 + VOICE_SILENCE_MS - 1)).toBe(false);
    expect(shouldStopListening(start, start + 2000, start + 2000 + VOICE_SILENCE_MS)).toBe(true);
    // não falou nada desde o começo
    expect(shouldStopListening(start, null, start + VOICE_NO_SPEECH_MS - 1)).toBe(false);
    expect(shouldStopListening(start, null, start + VOICE_NO_SPEECH_MS)).toBe(true);
    // falando sem parar, um limite
    expect(shouldStopListening(start, start + VOICE_MAX_MS, start + VOICE_MAX_MS)).toBe(true);
  });

  it("Falar a pergunta: o volume do microfone separa fala de silêncio", () => {
    expect(soundLevel([])).toBe(0);
    expect(soundLevel([0, 0, 0, 0])).toBe(0);
    expect(soundLevel([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5);
    expect(soundLevel(new Float32Array([0.01, -0.01]))).toBeCloseTo(0.01);
  });

  it("Ouvir a resposta: lê o texto e a observação, até o limite do serviço de voz", () => {
    expect(spokenText({ text: "A partir de 16/04/2026." })).toBe("A partir de 16/04/2026.");
    expect(spokenText({ text: "Ainda não.", note: "A regra mudou em 01/03/2026: antes eram 60 dias." })).toBe(
      "Ainda não. A regra mudou em 01/03/2026: antes eram 60 dias.",
    );
    const long = spokenText({ text: "palavra ".repeat(400) });
    expect(long.length).toBeLessThanOrEqual(LIMITS.speak);
    expect(long.endsWith("palavra")).toBe(true);
  });

  it("De onde vem a voz: VITE_VOICE_MODE escolhe browser (padrão), api ou off", () => {
    expect(voiceMode(undefined)).toBe("browser");
    expect(voiceMode("")).toBe("browser");
    expect(voiceMode("browser")).toBe("browser");
    expect(voiceMode("api")).toBe("api");
    expect(voiceMode(" API ")).toBe("api");
    expect(voiceMode("off")).toBe("off");
    expect(voiceMode("elevenlabs")).toBe("browser");
    expect(voiceButtons("off", full)).toEqual({ mic: false, listen: false });
    expect(voiceButtons("browser", full)).toEqual({ mic: true, listen: true });
    expect(voiceButtons("api", full)).toEqual({ mic: true, listen: true });
  });

  it("De onde vem a voz: no modo api, o áudio vem da nossa API", async () => {
    const { io, calls } = fakeIO();
    expect(await sayAloud("api", new AbortController().signal, io)).toBe("api");
    expect(calls).toEqual(["api", "play"]);
    const browser = fakeIO();
    expect(await sayAloud("browser", new AbortController().signal, browser.io)).toBe("browser");
    expect(browser.calls).toEqual(["browser"]);
  });

  it("Sem suporte ou sem permissão: sem reconhecimento de voz, o microfone não aparece", () => {
    expect(voiceButtons("browser", { ...full, recognition: false })).toEqual({ mic: false, listen: true });
    expect(voiceButtons("browser", none)).toEqual({ mic: false, listen: false });
    expect(voiceButtons("api", { ...full, recorder: false })).toEqual({ mic: false, listen: true });
  });

  it("Sem suporte ou sem permissão: sem permissão de microfone, aviso para liberar", () => {
    expect(recognitionProblem("not-allowed")).toBe("denied");
    expect(recognitionProblem("service-not-allowed")).toBe("denied");
    expect(microphoneProblem(new DOMException("Permission denied", "NotAllowedError"))).toBe("denied");
    expect(microphoneProblem({ name: "SecurityError" })).toBe("denied");
    // silêncio ou parada pela própria pessoa não têm aviso
    expect(recognitionProblem("no-speech")).toBeNull();
    expect(recognitionProblem("aborted")).toBeNull();
  });

  it("Falha ou demora (modo api): a escuta avisa e a leitura cai para a voz do navegador", async () => {
    expect(recognitionProblem("network")).toBe("failed");
    expect(recognitionProblem("audio-capture")).toBe("failed");
    expect(microphoneProblem(new DOMException("No device", "NotFoundError"))).toBe("failed");
    expect(microphoneProblem("??")).toBe("failed");

    const apiDown = fakeIO({ api: true });
    expect(await sayAloud("api", new AbortController().signal, apiDown.io)).toBe("browser");
    expect(apiDown.calls).toEqual(["api", "browser"]);

    const cantPlay = fakeIO({ play: true });
    expect(await sayAloud("api", new AbortController().signal, cantPlay.io)).toBe("browser");
    expect(cantPlay.calls).toEqual(["api", "play", "browser"]);

    const nothing = fakeIO({ api: true, browser: true });
    expect(await sayAloud("api", new AbortController().signal, nothing.io)).toBe("failed");
  });

  it("Ouvir a resposta: tocar de novo para, sem cair para outra voz", async () => {
    const stop = new AbortController();
    const calls: string[] = [];
    const io: SayAloudIO = {
      fromApi: async () => {
        calls.push("api");
        stop.abort();
        throw new Error("aborted");
      },
      playBlob: async () => void calls.push("play"),
      inBrowser: async () => void calls.push("browser"),
    };
    expect(await sayAloud("api", stop.signal, io)).toBe("stopped");
    expect(calls).toEqual(["api"]);
  });

  it("Idioma: o microfone segue o idioma da tela; o 'Ouvir' lê no idioma da resposta, hoje sempre português", () => {
    expect(voiceLangs("pt")).toEqual({ listen: "pt", read: "pt" });
    expect(voiceLangs("en")).toEqual({ listen: "en", read: "pt" });
    expect(speechLang("pt")).toBe("pt-BR");
    expect(speechLang("en")).toBe("en-US");
    const voices = [
      { name: "Joana", lang: "pt-PT" },
      { name: "Luciana", lang: "pt_BR" },
      { name: "Samantha", lang: "en-US" },
      { name: "Daniel", lang: "en-GB" },
    ];
    expect(pickVoice(voices, "pt")?.name).toBe("Luciana");
    expect(pickVoice(voices, "en")?.name).toBe("Samantha");
    expect(pickVoice([{ name: "Joana", lang: "pt-PT" }], "pt")?.name).toBe("Joana");
    expect(pickVoice([{ name: "Anna", lang: "de-DE" }], "pt")).toBeUndefined();
  });
});

describe("demo pública sem voz", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("Demo pública: o build do Docker sai com a voz desligada, e o código da voz continua aqui", () => {
    expect(read("../../Dockerfile")).toMatch(/^ARG VITE_VOICE_MODE=off\r?$/m);
    expect(read("../../../../docker-compose.yml")).toMatch(/VITE_VOICE_MODE: \$\{VITE_VOICE_MODE:-off\}/);
    expect(voiceButtons(voiceMode("off"), full)).toEqual({ mic: false, listen: false });
  });
});
