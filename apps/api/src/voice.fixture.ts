/**
 * ÁUDIO PARA OS TESTES DA VOZ. Uma gravação de verdade do MediaRecorder do Chrome (0,6 s de um tom, mono, WebM com
 * Opus) e um montador de WebM com a mesma forma, para os casos que o navegador não produz: gravação longa em taxa
 * baixa, outro codec, pacotes agrupados.
 */

/** 0,6 s gravados pelo Chrome (audio/webm;codecs=opus), em base64. */
const CHROME_RECORDING_B64 = [
  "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",
  "gdc=",
].join("");

export const chromeRecording = (): Buffer => Buffer.from(CHROME_RECORDING_B64, "base64");

/** Um elemento EBML: identificador, tamanho (ou "até o fim", como o navegador grava ao vivo) e conteúdo. */
function element(id: number[], content: Buffer, open = false): Buffer {
  const size = Buffer.alloc(8);
  if (open) size.fill(0xff);
  else size.writeBigUInt64BE(BigInt(content.length));
  size[0] = open ? 0x01 : size[0]! | 0x01;
  return Buffer.concat([Buffer.from(id), size, content]);
}

export interface WebmOptions {
  /** O codec da faixa. Padrão: A_OPUS. */
  codec?: string;
  /** O primeiro byte de cada pacote Opus. Padrão: 0xf8, um quadro de 20 ms. */
  toc?: number;
  /** Bytes de cada pacote depois do primeiro. Padrão: 40. */
  packetBytes?: number;
  /** Marca os blocos como pacotes agrupados (lacing). */
  lacing?: boolean;
  /** Quantas faixas de áudio o arquivo declara. Padrão: 1. */
  tracks?: number;
  /** A duração que o cabeçalho declara, em milissegundos. Padrão: nenhuma. */
  declaredMs?: number;
  /** A unidade de tempo que o cabeçalho declara, em nanossegundos. Padrão: nenhuma (vale 1 ms). */
  timeScale?: number;
  /** Um pacote a mais, num segundo cluster com esta marca de tempo, em milissegundos. */
  gapMs?: number;
  /** A faixa declara conteúdo comprimido ou cifrado (ContentEncodings). */
  encoded?: boolean;
  /** Cada pacote num Block dentro de um BlockGroup, em vez de num SimpleBlock. */
  grouped?: boolean;
}

/** Um inteiro sem sinal em 4 bytes. */
const uint32 = (value: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};

/** Um WebM com `packets` pacotes Opus, na forma do que o navegador grava: cabeçalho, uma faixa e um bloco por pacote. */
export function webmOpus(packets: number, options: WebmOptions = {}): Buffer {
  const { codec = "A_OPUS", toc = 0xf8, packetBytes = 40, lacing = false, tracks = 1, declaredMs, timeScale, gapMs, encoded = false, grouped = false } = options;
  const header = element([0x1a, 0x45, 0xdf, 0xa3], element([0x42, 0x82], Buffer.from("webm")));
  const info: Buffer[] = [];
  if (timeScale !== undefined) info.push(element([0x2a, 0xd7, 0xb1], uint32(timeScale)));
  if (declaredMs !== undefined) {
    const duration = Buffer.alloc(8);
    duration.writeDoubleBE(declaredMs);
    info.push(element([0x44, 0x89], duration));
  }
  const track = (n: number) =>
    element(
      [0xae],
      Buffer.concat([element([0xd7], Buffer.from([n])), element([0x86], Buffer.from(codec, "latin1")), ...(encoded ? [element([0x6d, 0x80], Buffer.from([0x62, 0x40, 0x80]))] : [])]),
    );
  const trackList = element([0x16, 0x54, 0xae, 0x6b], Buffer.concat(Array.from({ length: tracks }, (_, i) => track(i + 1))));
  // número da faixa, 2 bytes de tempo, marcas (0x80 = quadro-chave; 0x02 = lacing), e o pacote
  const content = Buffer.concat([Buffer.from([0x81, 0x00, 0x00, lacing ? 0x82 : 0x80, toc]), Buffer.alloc(packetBytes, 0x55)]);
  const block = grouped ? element([0xa0], element([0xa1], content)) : element([0xa3], content);
  const cluster = (timeMs: number, count: number) => element([0x1f, 0x43, 0xb6, 0x75], Buffer.concat([element([0xe7], uint32(timeMs)), ...Array.from({ length: count }, () => block)]), true);
  const body = [...(info.length > 0 ? [element([0x15, 0x49, 0xa9, 0x66], Buffer.concat(info))] : []), trackList, cluster(0, packets), ...(gapMs !== undefined ? [cluster(gapMs, 1)] : [])];
  return Buffer.concat([header, element([0x18, 0x53, 0x80, 0x67], Buffer.concat(body), true)]);
}
