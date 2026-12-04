/**
 * QUANTO ÁUDIO HÁ NUMA GRAVAÇÃO. O microfone da tela grava WebM com Opus, e o serviço de voz cobra por segundo de
 * áudio, não por byte: um arquivo pequeno pode esconder muitos minutos em taxa baixíssima. Antes de mandar o áudio
 * ao serviço, a API lê o arquivo de ponta a ponta e soma a duração de cada pacote Opus (o primeiro byte do pacote
 * diz quanto ele dura). Qualquer coisa fora do que o navegador grava é recusada: outro formato, outro codec, pacotes
 * agrupados (lacing) ou um elemento que não fecha dentro do arquivo.
 */

const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const CODEC_ID = 0x86;
const CLUSTER = 0x1f43b675;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const SIMPLE_BLOCK = 0xa3;

/** Elementos que só agrupam outros: o leitor entra neles e segue lendo os filhos, na ordem do arquivo. */
const CONTAINERS: ReadonlySet<number> = new Set([SEGMENT, TRACKS, TRACK_ENTRY, CLUSTER, BLOCK_GROUP]);

const OPUS = "A_OPUS";

/** Quantos bytes tem um número de tamanho variável do EBML que começa com este byte (de 1 a 8), ou 0 se inválido. */
const vintLength = (first: number): number => (first === 0 ? 0 : Math.clz32(first) - 23);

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
 * tela grava. Para de somar e devolve o que somou assim que passa de `maxSeconds`.
 */
export function webmOpusSeconds(data: Buffer, maxSeconds: number): number | null {
  if (data.length < 8 || data.readUInt32BE(0) !== EBML_HEADER) return null;
  const maxMicros = maxSeconds * 1_000_000;
  let pos = 0;
  let micros = 0;
  let opusTracks = 0;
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
    } else if (id === SIMPLE_BLOCK || id === BLOCK) {
      // número da faixa (tamanho variável), 2 bytes de tempo e 1 de marcas; depois, o pacote Opus
      const trackLength = vintLength(data[pos] ?? 0);
      const flagsAt = pos + trackLength + 2;
      if (trackLength === 0 || flagsAt >= end) return null;
      // pacotes agrupados num bloco só esconderiam a duração
      if (data[flagsAt]! & 0x06) return null;
      const packet = opusPacketMicros(data, flagsAt + 1, end);
      if (packet === null) return null;
      micros += packet;
      if (micros > maxMicros) return micros / 1_000_000;
    }
    pos = end;
  }
  // exatamente uma faixa, de Opus: com duas, o serviço poderia ler a outra
  return opusTracks === 1 ? micros / 1_000_000 : null;
}
