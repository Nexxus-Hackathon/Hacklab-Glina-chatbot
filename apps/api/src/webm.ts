/**
 * QUANTO ÁUDIO HÁ NUMA GRAVAÇÃO. O microfone da tela grava WebM com Opus, e o serviço de voz cobra por segundo de
 * áudio, não por byte: um arquivo pequeno pode esconder muitos minutos em taxa baixíssima. Antes de mandar o áudio
 * ao serviço, a API lê o arquivo de ponta a ponta e mede a duração de três jeitos: a soma dos pacotes Opus (o
 * primeiro byte do pacote diz quanto ele dura), a duração que o cabeçalho declara e o intervalo entre as marcas de
 * tempo dos blocos. Vale a maior. Qualquer coisa fora do que o navegador grava é recusada: outro formato, outro
 * codec, pacotes agrupados (lacing), conteúdo comprimido ou cifrado, outra unidade de tempo ou um elemento que não
 * fecha dentro do arquivo.
 */

const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const CODEC_ID = 0x86;
const CONTENT_ENCODINGS = 0x6d80;
const CLUSTER = 0x1f43b675;
const CLUSTER_TIME = 0xe7;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const SIMPLE_BLOCK = 0xa3;

/** Elementos que só agrupam outros: o leitor entra neles e segue lendo os filhos, na ordem do arquivo. */
const CONTAINERS: ReadonlySet<number> = new Set([SEGMENT, INFO, TRACKS, TRACK_ENTRY, CLUSTER, BLOCK_GROUP]);

const OPUS = "A_OPUS";

/** A unidade de tempo que os navegadores gravam, em nanossegundos: 1 ms. */
const MILLISECOND = 1_000_000;

/** Quantos bytes tem um número de tamanho variável do EBML que começa com este byte (de 1 a 8), ou 0 se inválido. */
const vintLength = (first: number): number => (first === 0 ? 0 : Math.clz32(first) - 23);

/** Um inteiro sem sinal de até 8 bytes, ou null fora disso. */
function uint(data: Buffer, start: number, end: number): number | null {
  if (end - start > 8) return null;
  let value = 0;
  for (let i = start; i < end; i++) value = value * 256 + data[i]!;
  return value;
}

/** A duração, em microssegundos, de cada quadro de um pacote Opus, pela configuração do primeiro byte (RFC 6716, 3.1). */
function opusFrameMicros(config: number): number {
  if (config < 12) return [10_000, 20_000, 40_000, 60_000][config % 4]!;
  if (config < 16) return [10_000, 20_000][config % 2]!;
  return [2_500, 5_000, 10_000, 20_000][config % 4]!;
}

/** A duração de um pacote Opus em microssegundos, ou null se o pacote não segue a RFC (mais de 120 ms, vazio). */
function opusPacketMicros(data: Buffer, start: number, end: number): number | null {
  if (start >= end) return null;
  const toc = data[start]!;
  const code = toc & 0x03;
  let frames = code === 0 ? 1 : 2;
  if (code === 3) {
    if (start + 1 >= end) return null;
    frames = data[start + 1]! & 0x3f;
    if (frames === 0) return null;
  }
  const micros = frames * opusFrameMicros(toc >> 3);
  return micros > 120_000 ? null : micros;
}

/**
 * A duração do áudio de uma gravação WebM com Opus, em segundos, ou null quando o arquivo não é o que o microfone da
 * tela grava. É a maior entre a soma dos pacotes, a duração declarada e o intervalo das marcas de tempo. Para de ler
 * e devolve o que mediu assim que passa de `maxSeconds`.
 */
export function webmOpusSeconds(data: Buffer, maxSeconds: number): number | null {
  if (data.length < 8 || data.readUInt32BE(0) !== EBML_HEADER) return null;
  const maxMicros = maxSeconds * 1_000_000;
  let pos = 0;
  /** A soma dos pacotes. */
  let micros = 0;
  /** A duração que o cabeçalho declara, em milissegundos. */
  let declared = 0;
  /** A marca de tempo do cluster em leitura e as marcas do primeiro bloco e do fim do último, em milissegundos. */
  let clusterTime = 0;
  let firstTime = Infinity;
  let lastTime = 0;
  let opusTracks = 0;
  const longest = (): number => Math.max(micros, declared * 1000, lastTime > firstTime ? (lastTime - firstTime) * 1000 : 0);
  while (pos < data.length) {
    // o identificador do elemento: de 1 a 4 bytes, com os bits de marca
    const idLength = vintLength(data[pos]!);
    if (idLength === 0 || idLength > 4 || pos + idLength >= data.length) return null;
    const id = data.readUIntBE(pos, idLength);
    pos += idLength;
    // o tamanho: de 1 a 8 bytes; todos os bits ligados quer dizer "até o fim", e só vale em quem agrupa
    const sizeLength = vintLength(data[pos]!);
    if (sizeLength === 0 || pos + sizeLength > data.length) return null;
    let size = data[pos]! & (0xff >> sizeLength);
    let open = size === 0xff >> sizeLength;
    for (let i = 1; i < sizeLength; i++) {
      const byte = data[pos + i]!;
      open = open && byte === 0xff;
      size = size * 256 + byte;
    }
    pos += sizeLength;
    if (CONTAINERS.has(id)) continue;
    const end = pos + size;
    if (open || end > data.length) return null;
    if (id === CODEC_ID) {
      if (data.toString("latin1", pos, end) !== OPUS) return null;
      opusTracks += 1;
    } else if (id === CONTENT_ENCODINGS) {
      // conteúdo comprimido ou cifrado: o pacote guardado não seria o pacote que o serviço toca
      return null;
    } else if (id === TIMECODE_SCALE) {
      // com outra unidade, as marcas de tempo e a duração declarada valeriam outra coisa
      if (uint(data, pos, end) !== MILLISECOND) return null;
    } else if (id === DURATION) {
      const value = size === 4 ? data.readFloatBE(pos) : size === 8 ? data.readDoubleBE(pos) : NaN;
      if (!(value >= 0) || !Number.isFinite(value)) return null;
      declared = Math.max(declared, value);
    } else if (id === CLUSTER_TIME) {
      const time = uint(data, pos, end);
      if (time === null) return null;
      clusterTime = time;
    } else if (id === SIMPLE_BLOCK || id === BLOCK) {
      // número da faixa (tamanho variável), 2 bytes de tempo (em relação ao cluster) e 1 de marcas; depois, o pacote Opus
      const trackLength = vintLength(data[pos] ?? 0);
      const flagsAt = pos + trackLength + 2;
      if (trackLength === 0 || flagsAt >= end) return null;
      // pacotes agrupados num bloco só esconderiam a duração
      if (data[flagsAt]! & 0x06) return null;
      const packet = opusPacketMicros(data, flagsAt + 1, end);
      if (packet === null) return null;
      micros += packet;
      const time = clusterTime + data.readInt16BE(pos + trackLength);
      firstTime = Math.min(firstTime, time);
      lastTime = Math.max(lastTime, time + packet / 1000);
    }
    if (longest() > maxMicros) return longest() / 1_000_000;
    pos = end;
  }
  // exatamente uma faixa, de Opus: com duas, o serviço poderia ler a outra
  return opusTracks === 1 ? longest() / 1_000_000 : null;
}
