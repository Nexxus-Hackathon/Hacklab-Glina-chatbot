import { createHash } from "node:crypto";
import { LIMITS } from "@app/contract";
import type { Lang } from "@app/contract";

/**
 * O SERVIÇO DE VOZ. As rotas /voice/speak e /voice/transcribe chamam o ElevenLabs daqui, com a chave que só a API
 * conhece. A rota é pública e cada pedido gasta a cota do plano, então:
 * - só é lido em voz alta o texto de uma resposta que a própria API deu (SpokenAnswers);
 * - o áudio de uma frase já lida fica na memória, e a mesma frase não é pedida duas vezes;
 * - há um teto de caracteres por dia, para todos e para cada IP, e um teto de transcrições por dia;
 * - cada chamada tem tempo máximo, e só algumas correm ao mesmo tempo.
 * Nada do que é lido ou dito vai para o log.
 */

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/**
 * AS RESPOSTAS QUE PODEM SER LIDAS. O /ask anota aqui o texto falado de cada resposta (`spokenText`, do contrato), e o
 * /voice/speak só lê o que está anotado: a rota não serve de leitor para um texto qualquer. Guarda só o hash, das
 * últimas respostas, na memória.
 */
export class SpokenAnswers {
  private readonly seen = new Set<string>();

  constructor(private readonly capacity = 5000) {}

  remember(text: string): void {
    const key = sha256(text);
    // volta para o fim da fila: a mais antiga é a primeira a sair
    this.seen.delete(key);
    this.seen.add(key);
    if (this.seen.size > this.capacity) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
  }

  has(text: string): boolean {
    return this.seen.has(sha256(text));
  }
}

/** Token das respostas que podem ser lidas: o /ask anota e o /voice/speak consulta a mesma lista. */
export const SPOKEN_ANSWERS = Symbol("SPOKEN_ANSWERS");

/** O serviço de voz não respondeu, recusou o pedido, está ocupado ou o teto do dia acabou. */
export class VoiceUnavailable extends Error {
  constructor(readonly reason: string) {
    super(`voice unavailable: ${reason}`);
    this.name = "VoiceUnavailable";
  }
}

/** O que as rotas de voz precisam. `canSpeak` é falso enquanto a voz não foi escolhida (ELEVENLABS_VOICE_ID). */
export interface VoiceService {
  readonly canSpeak: boolean;
  /** O áudio (audio/mpeg) do texto. `who` é quem pede (o IP), para o teto de cada um. */
  speak(text: string, lang: Lang, who?: string): Promise<Buffer>;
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
  dailyChars: 10_000,
  dailyCharsPerIp: 3_000,
  dailyTranscripts: 300,
  maxConcurrent: 6,
  cacheBytes: 32 * 1024 * 1024,
  /** Quantos IPs o teto por IP acompanha num dia. Passou disso, IP novo fica sem leitura até o dia virar. */
  maxTracked: 10_000,
} as const;

export interface ElevenLabsOptions {
  apiKey: string;
  voiceId?: string;
  ttsModel?: string;
  sttModel?: string;
  /** Endereço do serviço. Os testes apontam para um servidor de mentira. */
  url?: string;
  timeoutMs?: number;
  /** Caracteres lidos por dia, somando todo mundo (a memória não conta). */
  dailyChars?: number;
  /** Caracteres lidos por dia para cada IP (a memória não conta). */
  dailyCharsPerIp?: number;
  /** Transcrições por dia. */
  dailyTranscripts?: number;
  /** Chamadas ao serviço correndo ao mesmo tempo. */
  maxConcurrent?: number;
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

/** Falha em que o serviço não chegou a trabalhar: o que foi descontado do teto volta. */
const notCharged = (error: unknown): boolean => error instanceof VoiceUnavailable && (error.reason === "network" || error.reason.startsWith("status "));

export class ElevenLabsVoice implements VoiceService {
  private readonly apiKey: string;
  private readonly voiceId: string;
  private readonly ttsModel: string;
  private readonly sttModel: string;
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly dailyChars: number;
  private readonly dailyCharsPerIp: number;
  private readonly dailyTranscripts: number;
  private readonly maxConcurrent: number;
  private readonly cacheBytes: number;
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  /** O áudio de cada frase já lida, da mais antiga para a mais nova. */
  private readonly cache = new Map<string, Buffer>();
  private cached = 0;
  /** A leitura em andamento de cada frase: quem pede a mesma frase no meio espera a mesma chamada. */
  private readonly reading = new Map<string, Promise<Buffer>>();
  private active = 0;
  private day = "";
  private chars = 0;
  private transcripts = 0;
  private readonly charsBy = new Map<string, number>();

  constructor(options: ElevenLabsOptions) {
    this.apiKey = options.apiKey;
    this.voiceId = options.voiceId?.trim() ?? "";
    this.ttsModel = options.ttsModel?.trim() || VOICE_DEFAULTS.ttsModel;
    this.sttModel = options.sttModel?.trim() || VOICE_DEFAULTS.sttModel;
    this.url = (options.url?.trim() || VOICE_DEFAULTS.url).replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? VOICE_DEFAULTS.timeoutMs;
    this.dailyChars = options.dailyChars ?? VOICE_DEFAULTS.dailyChars;
    this.dailyCharsPerIp = options.dailyCharsPerIp ?? VOICE_DEFAULTS.dailyCharsPerIp;
    this.dailyTranscripts = options.dailyTranscripts ?? VOICE_DEFAULTS.dailyTranscripts;
    this.maxConcurrent = options.maxConcurrent ?? VOICE_DEFAULTS.maxConcurrent;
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
      dailyCharsPerIp: positive(env.VOICE_DAILY_CHARS_PER_IP, VOICE_DEFAULTS.dailyCharsPerIp),
      dailyTranscripts: positive(env.VOICE_DAILY_TRANSCRIPTS, VOICE_DEFAULTS.dailyTranscripts),
      maxConcurrent: positive(env.VOICE_MAX_CONCURRENT, VOICE_DEFAULTS.maxConcurrent),
      log,
    });
  }

  get canSpeak(): boolean {
    return this.voiceId !== "";
  }

  async speak(text: string, lang: Lang, who = ""): Promise<Buffer> {
    if (!this.canSpeak) throw new VoiceUnavailable("no voice chosen");
    // o idioma só entra na chave quando o modelo o recebe: no multilingual v2, o áudio é o mesmo para pt e en
    const spoken = takesLanguage(this.ttsModel) ? lang : "";
    const key = sha256(`${this.ttsModel}\n${this.voiceId}\n${spoken}\n${text}`);
    const kept = this.cache.get(key);
    if (kept) {
      // volta para o fim da fila: a mais pedida é a última a sair
      this.cache.delete(key);
      this.cache.set(key, kept);
      this.log(`speak chars=${text.length} cache=hit`);
      return kept;
    }
    const running = this.reading.get(key);
    if (running) return running;
    const reading = this.read(key, text, spoken, who).finally(() => this.reading.delete(key));
    this.reading.set(key, reading);
    return reading;
  }

  private async read(key: string, text: string, lang: string, who: string): Promise<Buffer> {
    const leave = this.enter("speak");
    try {
      this.spendChars(text.length, who);
      const started = this.now();
      const body: Record<string, string> = { text, model_id: this.ttsModel };
      if (lang) body.language_code = lang;
      let audio: Buffer;
      try {
        const res = await this.call("speak", `/v1/text-to-speech/${encodeURIComponent(this.voiceId)}`, {
          method: "POST",
          headers: { "xi-api-key": this.apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify(body),
        });
        audio = Buffer.from(await this.body("speak", () => res.arrayBuffer()));
      } catch (error) {
        if (notCharged(error)) this.refundChars(text.length, who);
        throw error;
      }
      if (audio.length === 0) throw this.failed("speak", "empty audio");
      this.keep(key, audio);
      this.log(`speak chars=${text.length} cache=miss bytes=${audio.length} ms=${this.now() - started}`);
      return audio;
    } finally {
      leave();
    }
  }

  async transcribe(audio: Buffer, type: string, lang: Lang): Promise<string> {
    const leave = this.enter("transcribe");
    try {
      this.today();
      if (this.transcripts + 1 > this.dailyTranscripts) throw this.failed("transcribe", "daily budget");
      this.transcripts += 1;
      const started = this.now();
      const form = new FormData();
      form.set("model_id", this.sttModel);
      form.set("language_code", lang);
      // sem "(risos)" e "(música)" no meio da pergunta
      form.set("tag_audio_events", "false");
      form.set("file", new Blob([new Uint8Array(audio)], { type: type.split(";")[0]?.trim() || "audio/webm" }), "pergunta.webm");
      let data: { text?: unknown };
      try {
        const res = await this.call("transcribe", "/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": this.apiKey }, body: form });
        data = await this.body("transcribe", () => res.json() as Promise<{ text?: unknown }>);
      } catch (error) {
        if (notCharged(error)) this.transcripts -= 1;
        throw error;
      }
      const text = typeof data?.text === "string" ? data.text.replace(/\s+/g, " ").trim().slice(0, LIMITS.question) : "";
      this.log(`transcribe bytes=${audio.length} chars=${text.length} ms=${this.now() - started}`);
      return text;
    } finally {
      leave();
    }
  }

  /** Ocupa uma vaga de chamada ao serviço, ou recusa quando todas estão em uso. Devolve como soltar a vaga. */
  private enter(route: string): () => void {
    if (this.active >= this.maxConcurrent) throw this.failed(route, "busy");
    this.active += 1;
    return () => {
      this.active -= 1;
    };
  }

  /** Zera as contas quando o dia (UTC) muda. */
  private today(): void {
    const today = dayOf(this.now());
    if (today === this.day) return;
    this.day = today;
    this.chars = 0;
    this.transcripts = 0;
    this.charsBy.clear();
  }

  /** Desconta a leitura do teto do dia, o de todos e o de quem pede, ou recusa. */
  private spendChars(amount: number, who: string): void {
    this.today();
    const mine = this.charsBy.get(who) ?? 0;
    const untracked = !this.charsBy.has(who) && this.charsBy.size >= VOICE_DEFAULTS.maxTracked;
    if (this.chars + amount > this.dailyChars || mine + amount > this.dailyCharsPerIp || untracked) throw this.failed("speak", "daily budget");
    this.chars += amount;
    this.charsBy.set(who, mine + amount);
  }

  private refundChars(amount: number, who: string): void {
    this.chars = Math.max(0, this.chars - amount);
    this.charsBy.set(who, Math.max(0, (this.charsBy.get(who) ?? 0) - amount));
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
  private async body<T>(route: string, read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch {
      throw this.failed(route, "unreadable answer");
    }
  }
}
