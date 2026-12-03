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

/** Fala de uma aplicação: "apliquei", "a aplicação foi", "investi". */
const APPLICATION = /\b(apliquei|aplicacao|aplique|investi|appli)/;

/**
 * A data da aplicação escrita na pergunta (já em minúsculas e sem acento): "15/02/2026", "15/02" (no ano de hoje)
 * ou "15 de fevereiro de 2026". Devolve "invalid" quando há uma data que não existe, como 31/02, e null quando a
 * pergunta não fala de data de aplicação.
 */
export function parseApplicationDate(question: string, today: string): { date: string } | "invalid" | null {
  if (!APPLICATION.test(question)) return null;
  const year = Number(today.slice(0, 4));
  const numeric = question.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/);
  if (numeric) {
    const y = numeric[3] ? Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]) : year;
    const date = validDate(Number(numeric[1]), Number(numeric[2]), y);
    return date ? { date } : "invalid";
  }
  const written = question.match(new RegExp(`\\b(\\d{1,2}) de (${MONTHS.join("|")})(?: de (\\d{4}))?`));
  if (written) {
    const date = validDate(Number(written[1]), MONTHS.indexOf(written[2]) + 1, written[3] ? Number(written[3]) : year);
    return date ? { date } : "invalid";
  }
  return null;
}

/**
 * A pergunta conta quando a pessoa aplicou ("apliquei", "investi", "minha aplicação foi", "a aplicação de 15/02"):
 * a data escrita nela é a da aplicação. "Aplicação mínima" e "investir" não contam: ali a data é a da pergunta.
 */
const APPLICATION_EVENT =
  /\b(apliquei|aplicamos|investi|investimos|applied|invested)\b|\bminha aplicacao\b|\baplicacao (foi|feita|realizada|de|do dia|no dia|em)\b/;

/** A pergunta fala de uma aplicação feita numa data (recebe o texto sem acento). Mais estrita que a do motor de exemplo. */
export function mentionsApplication(question: string): boolean {
  return APPLICATION_EVENT.test(question);
}

/**
 * A data escrita numa pergunta que não fala de aplicação (já em minúsculas e sem acento), sempre com o ano:
 * "2026-09-15", "15/09/2026" (ou "15/09/26") e "15 de setembro de 2026". É a data em que a pergunta deve ser
 * respondida. Devolve "invalid" quando a data não existe, como 31/02/2026, e null quando não há data com ano.
 */
export function parseQuestionDate(question: string): { date: string } | "invalid" | null {
  const iso = question.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  const numeric = question.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/);
  const written = question.match(new RegExp(`\\b(\\d{1,2}) de (${MONTHS.join("|")}) de (\\d{4})\\b`));
  let parts: [number, number, number] | undefined;
  if (iso) parts = [Number(iso[3]), Number(iso[2]), Number(iso[1])];
  else if (numeric) parts = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3])];
  else if (written) parts = [Number(written[1]), MONTHS.indexOf(written[2]) + 1, Number(written[3])];
  if (!parts) return null;
  const date = validDate(...parts);
  return date ? { date } : "invalid";
}

/** Datas sem dia certo: "ontem", "mês passado". A resposta pede a data exata. Recebe o texto sem acento. */
const VAGUE_DATE = /\b(ontem|anteontem|mes passado|semana passada|yesterday|last (week|month))\b/;

export function hasVagueDate(question: string): boolean {
  return VAGUE_DATE.test(question);
}
