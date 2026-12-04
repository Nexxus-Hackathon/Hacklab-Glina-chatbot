import { createHash } from "node:crypto";
import { LIMITS } from "@app/contract";
import type { Lang } from "@app/contract";

/**
 * O SERVIÇO DE VOZ. As rotas /voice/speak e /voice/transcribe chamam o ElevenLabs daqui, com a chave que só a API
 * conhece. Cada chamada tem tempo máximo; o áudio de uma frase já lida fica na memória, para a mesma resposta não
 * custar duas vezes; e há um teto por dia, porque a rota é pública e cada pedido gasta a cota do plano.
 * Nada do que é lido ou dito vai para o log.
 */

/** O serviço de voz não respondeu, recusou o pedido ou o teto do dia acabou. O motivo vai para o log, sem o texto. */
export class VoiceUnavailable extends Error {
  constructor(readonly reason: string) {
    super(`voice unavailable: ${reason}`);
    this.name = "VoiceUnavailable";
  }
}

/** O que as rotas de voz precisam. `canSpeak` é falso enquanto a voz não foi escolhida (ELEVENLABS_VOICE_ID). */
export interface VoiceService {
  readonly canSpeak: boolean;
  /** O áudio (audio/mpeg) do texto. */
  speak(text: string, lang: Lang): Promise<Buffer>;
  /** O que foi dito no áudio gravado. `type` é o Content-Type do pedido (audio/webm). */
  transcribe(audio: Buffer, type: string, lang: Lang): Promise<string>;
}

/** Token do serviço de voz. Sem ele no módulo, o controller responde 501. */
export const VOICE_SERVICE = Symbol("VOICE_SERVICE");

/** O maior áudio aceito em /voice/transcribe: 30 s de gravação do navegador ficam bem abaixo disso. */
export const VOICE_AUDIO_LIMIT = "1mb";

export const VOICE_DEFAULTS = {
  url: "https://api.elevenlabs.io",
  ttsModel: "eleven_multilingual_v2",
  sttModel: "scribe_v2",
  timeoutMs: 12_000,
  dailyChars: 20_000,
  dailyTranscripts: 300,
  cacheBytes: 32 * 1024 * 1024,
} as const;

export interface ElevenLabsOptions {
  apiKey: string;
  voiceId?: string;
  ttsModel?: string;
  sttModel?: string;
  /** Endereço do serviço. Os testes apontam para um servidor de mentira. */
  url?: string;
  timeoutMs?: number;
  /** Caracteres lidos por dia (a memória não conta). */
  dailyChars?: number;
  /** Transcrições por dia. */
  dailyTranscripts?: number;
  cacheBytes?: number;
  fetch?: typeof fetch;
  now?: () => number;
  /** Uma linha por chamada, sem texto nem áudio. */
  log?: (line: string) => void;
}

const positive = (raw: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/** O dia (UTC) de um instante: o teto zera quando ele muda. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Só os modelos v2.5 aceitam o idioma forçado; o multilingual v2 recusa o campo e reconhece o idioma pelo texto. */
const takesLanguage = (model: string): boolean => model.endsWith("_v2_5");

export class ElevenLabsVoice implements VoiceService {
  private readonly apiKey: string;
  private readonly voiceId: string;
  private readonly ttsModel: string;
  private readonly sttModel: string;
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly dailyChars: number;
  private readonly dailyTranscripts: number;
  private readonly cacheBytes: number;
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  /** O áudio de cada frase já lida, da mais antiga para a mais nova. */
  private readonly cache = new Map<string, Buffer>();
  private cached = 0;
  private day = "";
  private chars = 0;
  private transcripts = 0;

  constructor(options: ElevenLabsOptions) {
    this.apiKey = options.apiKey;
    this.voiceId = options.voiceId?.trim() ?? "";
    this.ttsModel = options.ttsModel?.trim() || VOICE_DEFAULTS.ttsModel;
    this.sttModel = options.sttModel?.trim() || VOICE_DEFAULTS.sttModel;
    this.url = (options.url?.trim() || VOICE_DEFAULTS.url).replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? VOICE_DEFAULTS.timeoutMs;
    this.dailyChars = options.dailyChars ?? VOICE_DEFAULTS.dailyChars;
    this.dailyTranscripts = options.dailyTranscripts ?? VOICE_DEFAULTS.dailyTranscripts;
    this.cacheBytes = options.cacheBytes ?? VOICE_DEFAULTS.cacheBytes;
    this.fetch = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
  }

  /** O serviço a partir do ambiente, ou `undefined` sem ELEVENLABS_API_KEY (as rotas respondem 501). */
  static fromEnv(env: Record<string, string | undefined> = process.env, log?: (line: string) => void): ElevenLabsVoice | undefined {
    const apiKey = env.ELEVENLABS_API_KEY?.trim();
    if (!apiKey) return undefined;
    return new ElevenLabsVoice({
      apiKey,
      voiceId: env.ELEVENLABS_VOICE_ID,
      ttsModel: env.ELEVENLABS_TTS_MODEL,
      sttModel: env.ELEVENLABS_STT_MODEL,
      url: env.ELEVENLABS_URL,
      timeoutMs: positive(env.VOICE_TIMEOUT_MS, VOICE_DEFAULTS.timeoutMs),
      dailyChars: positive(env.VOICE_DAILY_CHARS, VOICE_DEFAULTS.dailyChars),
      dailyTranscripts: positive(env.VOICE_DAILY_TRANSCRIPTS, VOICE_DEFAULTS.dailyTranscripts),
      log,
    });
  }

  get canSpeak(): boolean {
    return this.voiceId !== "";
  }

  async speak(text: string, lang: Lang): Promise<Buffer> {
    if (!this.canSpeak) throw new VoiceUnavailable("no voice chosen");
    const key = createHash("sha256").update(`${this.ttsModel}\n${this.voiceId}\n${lang}\n${text}`).digest("hex");
    const kept = this.cache.get(key);
    if (kept) {
      // volta para o fim da fila: a mais pedida é a última a sair
      this.cache.delete(key);
      this.cache.set(key, kept);
      this.log(`speak chars=${text.length} cache=hit`);
      return kept;
    }
    this.spend("chars", text.length);
    const started = this.now();
    const body: Record<string, string> = { text, model_id: this.ttsModel };
    if (takesLanguage(this.ttsModel)) body.language_code = lang;
    const res = await this.call("speak", `/v1/text-to-speech/${encodeURIComponent(this.voiceId)}`, {
      method: "POST",
      headers: { "xi-api-key": this.apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify(body),
    });
    const audio = Buffer.from(await this.read("speak", () => res.arrayBuffer()));
    if (audio.length === 0) throw this.failed("speak", "empty audio");
    this.keep(key, audio);
    this.log(`speak chars=${text.length} cache=miss bytes=${audio.length} ms=${this.now() - started}`);
    return audio;
  }

  async transcribe(audio: Buffer, type: string, lang: Lang): Promise<string> {
    this.spend("transcripts", 1);
    const started = this.now();
    const form = new FormData();
    form.set("model_id", this.sttModel);
    form.set("language_code", lang);
    // sem "(risos)" e "(música)" no meio da pergunta
    form.set("tag_audio_events", "false");
    form.set("file", new Blob([new Uint8Array(audio)], { type: type.split(";")[0]?.trim() || "audio/webm" }), "pergunta.webm");
    const res = await this.call("transcribe", "/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": this.apiKey }, body: form });
    const data = await this.read("transcribe", () => res.json() as Promise<{ text?: unknown }>);
    const text = typeof data?.text === "string" ? data.text.replace(/\s+/g, " ").trim().slice(0, LIMITS.question) : "";
    this.log(`transcribe bytes=${audio.length} chars=${text.length} ms=${this.now() - started}`);
    return text;
  }

  /** Desconta do teto do dia ou recusa. O teto zera quando o dia (UTC) muda. */
  private spend(what: "chars" | "transcripts", amount: number): void {
    const today = dayOf(this.now());
    if (today !== this.day) {
      this.day = today;
      this.chars = 0;
      this.transcripts = 0;
    }
    const limit = what === "chars" ? this.dailyChars : this.dailyTranscripts;
    if (this[what] + amount > limit) {
      this.log(`${what === "chars" ? "speak" : "transcribe"} refused: daily budget`);
      throw new VoiceUnavailable("daily budget");
    }
    this[what] += amount;
  }

  private keep(key: string, audio: Buffer): void {
    if (audio.length > this.cacheBytes) return;
    this.cache.set(key, audio);
    this.cached += audio.length;
    for (const [oldest, bytes] of this.cache) {
      if (this.cached <= this.cacheBytes) break;
      this.cache.delete(oldest);
      this.cached -= bytes.length;
    }
  }

  private failed(route: string, reason: string): VoiceUnavailable {
    this.log(`${route} failed: ${reason}`);
    return new VoiceUnavailable(reason);
  }

  /** A chamada ao serviço, com tempo máximo. Status de erro e falha de rede viram VoiceUnavailable, sem o corpo. */
  private async call(route: string, path: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetch(this.url + path, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error) {
      throw this.failed(route, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network");
    }
    if (!res.ok) {
      // o corpo do erro pode repetir o texto enviado: fica fora do log
      await res.body?.cancel().catch(() => undefined);
      throw this.failed(route, `status ${res.status}`);
    }
    return res;
  }

  /** Lê o corpo da resposta; cortado no meio ou fora do formato, é falha do serviço. */
  private async read<T>(route: string, body: () => Promise<T>): Promise<T> {
    try {
      return await body();
    } catch {
      throw this.failed(route, "unreadable answer");
    }
  }
}
