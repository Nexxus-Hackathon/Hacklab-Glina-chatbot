/**
 * DATAS DOS DOIS MOTORES. Toda data é texto AAAA-MM-DD e toda conta é feita em UTC, para dar o mesmo resultado no
 * navegador e no servidor, em qualquer fuso.
 */

const DAY_MS = 86_400_000;

function toTime(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromTime(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** A data de hoje em Brasília, onde a plataforma opera. */
export function todayIn(now: Date, timeZone = "America/Sao_Paulo"): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDays(date: string, days: number): string {
  return fromTime(toTime(date) + days * DAY_MS);
}

/** Soma dias úteis: pula sábado e domingo. Feriados ficam de fora. */
export function addBusinessDays(date: string, days: number): string {
  let time = toTime(date);
  let left = days;
  while (left > 0) {
    time += DAY_MS;
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return fromTime(time);
}

/** Quantos dias de `from` até `to` (negativo se `to` vem antes). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toTime(to) - toTime(from)) / DAY_MS);
}

/** "2026-04-16" vira "16/04/2026". */
export function formatBr(date: string): string {
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

/** Monta a data e confere se ela existe: 31/02 não existe. */
function validDate(day: number, month: number, year: number): string | null {
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null;
  return fromTime(time);
}

const MONTHS = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Fala de uma aplicação: "apliquei", "a aplicação foi", "investi", "adquiri", "comprei", "minha aquisição". */
const APPLICATION = /\b(apliquei|aplicacao|aplique|investi|adquiri|comprei|appli)|\bminha aquisicao\b|\baquisicao (foi|feita|realizada)\b/;

/**
 * Uma data escrita no texto (já em minúsculas e sem acento): "2026-02-15", "15/02/2026", "15/02" (no ano de hoje)
 * ou "15 de fevereiro de 2026". Devolve "invalid" quando a data não existe, como 31/02, e null quando não há data.
 */
export function parseEventDate(text: string, today: string): { date: string } | "invalid" | null {
  const year = Number(today.slice(0, 4));
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const date = validDate(Number(iso[3]), Number(iso[2]), Number(iso[1]));
    return date ? { date } : "invalid";
  }
  const numeric = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/);
  if (numeric) {
    const y = numeric[3] ? Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]) : year;
    const date = validDate(Number(numeric[1]), Number(numeric[2]), y);
    return date ? { date } : "invalid";
  }
  const written = text.match(new RegExp(`\\b(\\d{1,2}) de (${MONTHS.join("|")})(?: de (\\d{4}))?`));
  if (written) {
    const date = validDate(Number(written[1]), MONTHS.indexOf(written[2]) + 1, written[3] ? Number(written[3]) : year);
    return date ? { date } : "invalid";
  }
  return null;
}

/**
 * A data da aplicação escrita na pergunta (já em minúsculas e sem acento), nos formatos de `parseEventDate`.
 * Devolve null quando a pergunta não fala de aplicação. É a leitura do motor de exemplo.
 */
export function parseApplicationDate(question: string, today: string): { date: string } | "invalid" | null {
  if (!APPLICATION.test(question)) return null;
  return parseEventDate(question, today);
}

/**
 * A pergunta conta quando a pessoa aplicou ("apliquei", "investiu", "depositei", "comprei cotas", "adquiri", "entrei
 * no fundo", "minha aplicação foi", "a aplicação de 15/02"): a data escrita nela é a da aplicação, que é a aquisição
 * das cotas. "Aplicação mínima", "taxa de aquisição em 15/09" e "investir" não contam: ali a data é a da pergunta.
 */
const APPLICATION_EVENT =
  /\b(apliquei|aplicou|aplicaram|aplicamos|aplicado|aplicada|investi|investiu|investimos|investiram|depositei|depositou|depositamos|comprei cotas|comprou cotas|comprou|adquiri|adquiriu|adquirimos|adquiriram|entrei no fundo|entrou no fundo|applied|invested)\b|\bminha (aplicacao|aquisicao)\b|\baplicacao (foi|feita|realizada|de|do dia|no dia|em)\b|\baquisicao (foi|feita|realizada)\b/;

/** A pergunta fala de uma aplicação feita numa data (recebe o texto sem acento). Mais estrita que a do motor de exemplo. */
export function mentionsApplication(question: string): boolean {
  return APPLICATION_EVENT.test(question);
}

/**
 * antes: "antes de 01/03/2026" (vale o dia anterior); depois: "depois de", "após" (o dia seguinte); ate: "até" (sem
 * dia certo); em: a própria data.
 */
export type DateRelation = "em" | "antes" | "depois" | "ate";

/** A preposição logo antes da data, no texto sem acento. */
function relationBefore(prefix: string): DateRelation {
  // "antes do dia", "após o mês de", "até o ano de": a palavra do período entre a preposição e a data não muda a
  // relação
  const unit = String.raw`(\s+(o\s+)?(dia|mes|ano)(\s+de)?)?`;
  if (new RegExp(String.raw`\bantes d[eo]${unit}\s*$`).test(prefix)) return "antes";
  if (new RegExp(String.raw`\b(depois d[eo]|apos(\s+o)?)${unit}\s*$`).test(prefix)) return "depois";
  if (new RegExp(String.raw`\bate(\s+o)?${unit}\s*$`).test(prefix)) return "ate";
  return "em";
}

/** Há uma data com preposição de antes, depois ou até ("antes de 01/03", "até 15 de março"). Texto sem acento. */
export function hasDateWithPreposition(text: string): boolean {
  return /\b(antes d[eo]|depois d[eo]|apos|ate)\s+(o\s+)?(dia\s+)?(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|\d{1,2} de [a-z]+)/.test(text);
}

/** Último dia do mês (mês de 1 a 12). */
function lastDayOf(year: number, month: number): string {
  return fromTime(Date.UTC(year, month, 0));
}

/** Um mês ou um ano sem dia, escrito no texto sem acento: o primeiro e o último dia, e o trecho que o escreve. */
export interface Period {
  from: string;
  to: string;
  /** O trecho do texto (normalizado) que escreve o período. */
  span: string;
  /** Posição do trecho no texto. */
  index: number;
}

/** "setembro de 2026", "setembro/2026" e "mes de setembro de 2026". */
const MONTH_YEAR = new RegExp(`\\b(?:mes de )?(${MONTHS.join("|")})(?:\\s+de|\\s*\\/|\\s+do ano de)?\\s+(\\d{4})\\b|\\b(${MONTHS.join("|")})\\/(\\d{4})\\b`);
/** "09/2026": mês e ano em algarismos, sem o dia. */
const NUMERIC_MONTH = /\b(\d{1,2})\/(\d{4})\b/;
/**
 * Ano sozinho, só depois de preposição de tempo: "em 2027", "durante 2026", "no ano de 2026", "antes de 2027". Valor
 * de dinheiro ou de cotas logo depois ("em 2026 dólares") não é ano, nem número seguido de unidade de tempo ("depois de
 * 2000 dias", "em 2026 dias").
 */
const YEAR_ONLY =
  /\b(?:em|durante|no ano de|ao longo de|antes d[eo]|depois d[eo]|apos|ate)\s+(?:o ano de\s+)?(20\d{2})\b(?!\s*(?:[.,]\d|dolar|dolares|reais|real|usd|brl|cotas?\b|%|dias?\b|semanas?\b|quinzenas?\b|mes\b|meses\b|anos?\b|horas?\b|days?\b|weeks?\b|months?\b|years?\b))/;

/**
 * Mês ou ano sem dia no texto sem acento: "em setembro de 2026", "em 09/2026", "em 2027". Null quando não há, ou
 * quando o texto traz uma data com dia (essa vale mais).
 */
export function parsePeriod(text: string): Period | null {
  const month = MONTH_YEAR.exec(text);
  if (month) {
    const name = month[1] ?? month[3] ?? "";
    const year = Number(month[2] ?? month[4]);
    const m = MONTHS.indexOf(name) + 1;
    return { from: fromTime(Date.UTC(year, m - 1, 1)), to: lastDayOf(year, m), span: month[0], index: month.index };
  }
  const numeric = NUMERIC_MONTH.exec(text);
  if (numeric) {
    const m = Number(numeric[1]);
    const year = Number(numeric[2]);
    if (m >= 1 && m <= 12) return { from: fromTime(Date.UTC(year, m - 1, 1)), to: lastDayOf(year, m), span: numeric[0], index: numeric.index };
  }
  const year = YEAR_ONLY.exec(text);
  if (year?.[1] !== undefined) {
    // o ano fecha o trecho casado: a preposição fica antes dele
    const span = year[1];
    return { from: `${span}-01-01`, to: `${span}-12-31`, span, index: year.index + year[0].length - span.length };
  }
  return null;
}

/** A data da pergunta: o dia, a preposição antes dela e, quando a pergunta só dá mês ou ano, o período. */
export interface QuestionDate {
  /** AAAA-MM-DD; num período, o primeiro dia. */
  date: string;
  relation: DateRelation;
  /** Só quando a pergunta dá mês ou ano sem dia. */
  period?: Period;
}

/**
 * A data escrita numa pergunta que não fala de aplicação (já em minúsculas e sem acento), sempre com o ano:
 * "2026-09-15", "15/09/2026" (ou "15/09/26") e "15 de setembro de 2026", com a preposição que vem antes dela. É a
 * data em que a pergunta deve ser respondida. Sem data com dia, lê mês ou ano sem dia ("em setembro de 2026", "em
 * 09/2026", "em 2027") e devolve o primeiro dia com o período: quem chama decide se o período inteiro tem os mesmos
 * documentos. Devolve "invalid" quando a data não existe, como 31/02/2026, e null quando não há data com ano.
 */
export function parseQuestionDate(question: string): QuestionDate | "invalid" | null {
  const iso = question.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  const numeric = question.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/);
  const written = question.match(new RegExp(`\\b(\\d{1,2}) de (${MONTHS.join("|")}) de (\\d{4})\\b`));
  let parts: [number, number, number] | undefined;
  let found: RegExpMatchArray | null = null;
  if (iso) {
    parts = [Number(iso[3]), Number(iso[2]), Number(iso[1])];
    found = iso;
  } else if (numeric) {
    parts = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3])];
    found = numeric;
  } else if (written) {
    parts = [Number(written[1]), MONTHS.indexOf(written[2]) + 1, Number(written[3])];
    found = written;
  }
  if (!parts || !found) {
    const period = parsePeriod(question);
    if (!period) return null;
    return { date: period.from, relation: relationBefore(question.slice(0, period.index)), period };
  }
  const date = validDate(...parts);
  if (!date) return "invalid";
  return { date, relation: relationBefore(question.slice(0, found.index ?? 0)) };
}

/** Datas sem dia certo: "ontem", "mês passado". A resposta pede a data exata. Recebe o texto sem acento. */
const VAGUE_DATE = /\b(ontem|anteontem|mes passado|semana passada|yesterday|last (week|month))\b/;

export function hasVagueDate(question: string): boolean {
  return VAGUE_DATE.test(question);
}

/**
 * Palavra de aplicação em qualquer forma: "aplicação", "aportei", "investimento", "comprei", "depósito". "Aplicativo",
 * "aplicável" e "comprovante" são outras palavras.
 */
const APPLICATION_WORD = /\b(aplic(?!ativ|ave)\w*|apliqu\w*|aquisic\w*|adquir\w*|aport\w*|invest\w*|compr(?!ov)\w*|deposit\w*)\b/;

/**
 * "Ontem" ou "mês passado" no mesmo trecho (de uma pontuação a outra) de uma palavra de aplicação: a data sem dia
 * certo é a da aplicação ("fiz a aplicação no mês passado", "aportei ontem"). Recebe o texto sem acento.
 */
export function hasVagueApplicationDate(question: string): boolean {
  return question.split(/(?:(?<!\d),|,(?!\d)|[;:?!])+|\.(?!\d)/).some((clause) => VAGUE_DATE.test(clause) && APPLICATION_WORD.test(clause));
}

/**
 * O primeiro dia do mês anterior ao da data: o dia mais antigo que "ontem", "semana passada" ou "mês passado" podem
 * querer dizer.
 */
export function previousMonthStart(date: string): string {
  const [year = 0, month = 1] = date.split("-").map(Number);
  const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  return `${String(previous.year).padStart(4, "0")}-${String(previous.month).padStart(2, "0")}-01`;
}
