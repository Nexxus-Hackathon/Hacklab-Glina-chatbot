import { createHash } from "node:crypto";
import { LIMITS } from "@app/contract";
import type { Lang } from "@app/contract";
import { webmOpusSeconds } from "./webm";

/**
 * O SERVIÇO DE VOZ. As rotas /voice/speak e /voice/transcribe chamam o ElevenLabs daqui, com a chave que só a API
 * conhece. A rota é pública e cada pedido gasta a cota do plano, então:
 * - só é lido em voz alta o texto de uma resposta que a própria API deu (SpokenAnswers);
 * - o áudio de uma frase já lida fica na memória, e a mesma frase não é pedida duas vezes;
 * - a pergunta falada tem de ser a gravação que a tela faz (WebM com Opus, até 35 s): a duração é lida do arquivo
 *   antes de ele ir ao serviço, que cobra por segundo (webm.ts);
 * - há um teto por dia, para todos e para cada IP: caracteres lidos e segundos de áudio transcritos;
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

/** O áudio mandado não é a gravação que a tela faz: outro formato, outro codec ou longo demais. */
export class VoiceRejected extends Error {
  constructor(readonly reason: string) {
    super(`voice rejected: ${reason}`);
    this.name = "VoiceRejected";
  }
}

/** O que as rotas de voz precisam. `canSpeak` é falso enquanto a voz não foi escolhida (ELEVENLABS_VOICE_ID). */
export interface VoiceService {
  readonly canSpeak: boolean;
  /** O áudio (audio/mpeg) do texto. `who` é quem pede (o IP), para o teto de cada um. */
  speak(text: string, lang: Lang, who?: string): Promise<Buffer>;
  /** O que foi dito no áudio gravado (WebM com Opus). `who` é quem pede (o IP), para o teto de cada um. */
  transcribe(audio: Buffer, lang: Lang, who?: string): Promise<string>;
}

/** Token do serviço de voz. Sem ele no módulo, o controller responde 501. */
export const VOICE_SERVICE = Symbol("VOICE_SERVICE");

/** O maior áudio aceito em /voice/transcribe: 30 s de gravação do navegador, em estéreo, ficam em cerca de 500 kB. */
export const VOICE_AUDIO_LIMIT = "1mb";

/** A gravação mais longa aceita, em segundos: a tela para de ouvir aos 30 s. */
export const VOICE_MAX_SECONDS = 35;

export const VOICE_DEFAULTS = {
  url: "https://api.elevenlabs.io",
  ttsModel: "eleven_multilingual_v2",
  sttModel: "scribe_v2",
  timeoutMs: 12_000,
  /** O maior tempo máximo aceito: valor maior na configuração vale este. */
  maxTimeoutMs: 60_000,
  dailyChars: 10_000,
  dailyCharsPerIp: 3_000,
  dailyAudioSeconds: 1_800,
  dailyAudioSecondsPerIp: 300,
  maxConcurrent: 6,
  cacheBytes: 32 * 1024 * 1024,
  /** Quantos IPs o teto por IP acompanha num dia. Passou disso, IP novo fica sem voz até o dia virar. */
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
  /** Segundos de áudio transcritos por dia, somando todo mundo. */
  dailyAudioSeconds?: number;
  /** Segundos de áudio transcritos por dia para cada IP. */
  dailyAudioSecondsPerIp?: number;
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

/** O que o teto do dia conta: caracteres lidos e segundos de áudio transcritos. */
type Spent = "chars" | "seconds";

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
  private readonly dailyAudioSeconds: number;
  private readonly dailyAudioSecondsPerIp: number;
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
  private seconds = 0;
  /** O que cada IP já gastou hoje. */
  private readonly usedBy = new Map<string, Record<Spent, number>>();

  constructor(options: ElevenLabsOptions) {
    this.apiKey = options.apiKey;
    this.voiceId = options.voiceId?.trim() ?? "";
    this.ttsModel = options.ttsModel?.trim() || VOICE_DEFAULTS.ttsModel;
    this.sttModel = options.sttModel?.trim() || VOICE_DEFAULTS.sttModel;
    this.url = (options.url?.trim() || VOICE_DEFAULTS.url).replace(/\/$/, "");
    this.timeoutMs = Math.min(options.timeoutMs ?? VOICE_DEFAULTS.timeoutMs, VOICE_DEFAULTS.maxTimeoutMs);
    this.dailyChars = options.dailyChars ?? VOICE_DEFAULTS.dailyChars;
    this.dailyCharsPerIp = options.dailyCharsPerIp ?? VOICE_DEFAULTS.dailyCharsPerIp;
    this.dailyAudioSeconds = options.dailyAudioSeconds ?? VOICE_DEFAULTS.dailyAudioSeconds;
    this.dailyAudioSecondsPerIp = options.dailyAudioSecondsPerIp ?? VOICE_DEFAULTS.dailyAudioSecondsPerIp;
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
      dailyAudioSeconds: positive(env.VOICE_DAILY_AUDIO_SECONDS, VOICE_DEFAULTS.dailyAudioSeconds),
      dailyAudioSecondsPerIp: positive(env.VOICE_DAILY_AUDIO_SECONDS_PER_IP, VOICE_DEFAULTS.dailyAudioSecondsPerIp),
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
      this.spend("speak", "chars", text.length, who);
      const day = this.day;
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
        if (notCharged(error)) this.refund("chars", text.length, who, day);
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

  async transcribe(audio: Buffer, lang: Lang, who = ""): Promise<string> {
    // a duração vem do próprio arquivo, antes de qualquer gasto: o serviço cobra por segundo de áudio
    const length = webmOpusSeconds(audio, VOICE_MAX_SECONDS);
    if (length === null) {
      this.log(`transcribe refused: not a webm/opus recording bytes=${audio.length}`);
      throw new VoiceRejected("not a recording");
    }
    if (length > VOICE_MAX_SECONDS) {
      this.log(`transcribe refused: too long bytes=${audio.length}`);
      throw new VoiceRejected("too long");
    }
    const billed = Math.max(1, Math.ceil(length));
    const leave = this.enter("transcribe");
    try {
      this.spend("transcribe", "seconds", billed, who);
      const day = this.day;
      const started = this.now();
      const form = new FormData();
      form.set("model_id", this.sttModel);
      form.set("language_code", lang);
      // sem "(risos)" e "(música)" no meio da pergunta
      form.set("tag_audio_events", "false");
      form.set("file", new Blob([new Uint8Array(audio)], { type: "audio/webm" }), "pergunta.webm");
      let data: { text?: unknown };
      try {
        const res = await this.call("transcribe", "/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": this.apiKey }, body: form });
        data = await this.body("transcribe", () => res.json() as Promise<{ text?: unknown }>);
      } catch (error) {
        if (notCharged(error)) this.refund("seconds", billed, who, day);
        throw error;
      }
      const text = typeof data?.text === "string" ? data.text.replace(/\s+/g, " ").trim().slice(0, LIMITS.question) : "";
      this.log(`transcribe bytes=${audio.length} seconds=${billed} chars=${text.length} ms=${this.now() - started}`);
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
    this.seconds = 0;
    this.usedBy.clear();
  }

  /** Desconta do teto do dia, o de todos e o de quem pede, ou recusa. */
  private spend(route: string, what: Spent, amount: number, who: string): void {
    this.today();
    const mine = this.usedBy.get(who) ?? (this.usedBy.size < VOICE_DEFAULTS.maxTracked ? { chars: 0, seconds: 0 } : null);
    const [total, limit, limitEach] = what === "chars" ? [this.chars, this.dailyChars, this.dailyCharsPerIp] : [this.seconds, this.dailyAudioSeconds, this.dailyAudioSecondsPerIp];
    if (!mine || total + amount > limit || mine[what] + amount > limitEach) throw this.failed(route, "daily budget");
    this[what] += amount;
    mine[what] += amount;
    this.usedBy.set(who, mine);
  }

  /** Devolve o que foi descontado, se o dia ainda é o do gasto: depois da virada, a conta já zerou. */
  private refund(what: Spent, amount: number, who: string, day: string): void {
    if (day !== this.day) return;
    this[what] = Math.max(0, this[what] - amount);
    const mine = this.usedBy.get(who);
    if (mine) mine[what] = Math.max(0, mine[what] - amount);
  }

  private keep(key: string, audio: Buffer): void {
    if (audio.length > this.cacheBytes) return;
    const before = this.cache.get(key);
    if (before) {
      this.cache.delete(key);
      this.cached -= before.length;
    }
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
    } catch (error) {
      throw this.failed(route, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unreadable answer");
    }
  }
}
