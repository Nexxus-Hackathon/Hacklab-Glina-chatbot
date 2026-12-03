import type { Item, Lang } from "@app/contract";

const LOCALE: Record<Lang, string> = { pt: "pt-BR", en: "en-US" };

/** Data e hora curtas no idioma da tela. Sempre em UTC, para a mesma tela mostrar o mesmo em qualquer máquina. */
export function formatDateTime(iso: string, lang: Lang): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(LOCALE[lang], { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(date);
}

/**
 * Quando uma pergunta foi feita: dia, mês e hora, como "03/12, 20:41". No horário de quem está vendo a tela;
 * `timeZone` só muda isso nos testes.
 */
export function formatAsked(iso: string, lang: Lang, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(LOCALE[lang], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone }).format(date);
}

/** Dia e mês de uma data AAAA-MM-DD no idioma da tela: "01/03" em português, "03/01" em inglês. */
export function formatDayMonth(date: string, lang: Lang): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat(LOCALE[lang], { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(parsed);
}

/** Uma data AAAA-MM-DD no idioma da tela: "16/04/2026" em português, "04/16/2026" em inglês. */
export function formatDate(date: string, lang: Lang): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat(LOCALE[lang], { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(parsed);
}

/** O número de uma versão: "v2" vira "2". */
export function versionNumber(version: string): string {
  return version.replace(/^v/i, "");
}

/** Quantos itens estão em aberto e quantos existem. */
export function countOpen(items: Item[]): { open: number; total: number } {
  return { open: items.filter((item) => item.status === "open").length, total: items.length };
}
