import type { Lang } from "@app/contract";
import { initialLang } from "./lang";

/**
 * O WIDGET PARA COLAR. Funções puras usadas pelo widget.js (src/widget/embed.ts), que roda no site de outra pessoa,
 * e pela página "Colocar no seu site". Nada aqui importa React: o widget.js precisa ficar pequeno.
 */

/** Tamanho da janela do chat aberta pelo widget. */
export const WIDGET_PANEL = { width: 400, height: 640 } as const;

/** Abaixo desta largura de tela o chat do widget abre em tela cheia. */
export const WIDGET_FULLSCREEN_BELOW = 480;

/**
 * Recados entre a página e o chat do widget, por postMessage:
 * - close: o chat pede à página para fechar (Esc ou "Fechar" dentro do chat);
 * - ready: o chat carregou e já mostra o próprio "Fechar";
 * - hidden: a página fechou o chat (botão redondo ou Esc fora dele), que então cala a leitura e o microfone.
 */
export const WIDGET_MESSAGES = { close: "lina:close", ready: "lina:ready", hidden: "lina:hidden" } as const;
export type WidgetMessage = keyof typeof WIDGET_MESSAGES;

export type WidgetPosition = "left" | "right";

export interface WidgetOptions {
  position: WidgetPosition;
  /** Idioma pedido no código colado; null segue o do navegador. */
  lang: Lang | null;
}

/** "en", "EN", "en-US" viram en; "pt" e "pt-BR" viram pt; o resto fica sem idioma. */
export function langOption(value: string | null | undefined): Lang | null {
  const v = value?.trim().toLowerCase();
  if (v === "pt" || v?.startsWith("pt-")) return "pt";
  if (v === "en" || v?.startsWith("en-")) return "en";
  return null;
}

/** As opções do código colado: `data-position="left"` e `data-lang="en"`. Valor desconhecido fica no padrão. */
export function widgetOptions(data: { position?: string; lang?: string }): WidgetOptions {
  return {
    position: data.position?.trim().toLowerCase() === "left" ? "left" : "right",
    lang: langOption(data.lang),
  };
}

/** Idioma dos rótulos do botão redondo: o do código colado, senão o da página, senão o do navegador. */
export function widgetLang(option: Lang | null, pageLang: string | undefined, browser: string | undefined): Lang {
  return option ?? langOption(pageLang) ?? initialLang(null, browser);
}

/** Endereço do chat que o widget abre: a mesma Lina, ao lado do widget.js, em modo widget e no idioma pedido. */
export function widgetFrameUrl(scriptSrc: string, lang: Lang | null): string {
  const url = new URL("./", scriptSrc);
  url.searchParams.set("widget", "1");
  if (lang) url.searchParams.set("lang", lang);
  return url.href;
}

/** O código de uma linha para colar no site, com o endereço de onde a Lina está (`appUrl` termina em /). */
export function widgetSnippet(appUrl: string): string {
  return `<script src="${new URL("widget.js", appUrl).href}" defer></script>`;
}

/** Tamanho máximo da pergunta que chega pela URL. */
export const LINK_QUESTION_MAX = 300;

/**
 * Se a página é o chat aberto pelo widget (?widget=1), o idioma pedido na URL (?lang=en) e a pergunta que já vem
 * feita (?q=...), para um link abrir a página direto numa resposta.
 */
export function pageParams(search: string): { widget: boolean; lang: Lang | null; question: string | null } {
  const params = new URLSearchParams(search);
  const question = (params.get("q") ?? "").trim().slice(0, LINK_QUESTION_MAX);
  return { widget: params.get("widget") === "1", lang: langOption(params.get("lang")), question: question || null };
}

/** O recado no formato que vai pelo postMessage. */
export function widgetMessage(kind: WidgetMessage): { type: string } {
  return { type: WIDGET_MESSAGES[kind] };
}

/** Se o que chegou por postMessage é o recado `kind`. */
export function isWidgetMessage(data: unknown, kind: WidgetMessage): boolean {
  return typeof data === "object" && data !== null && (data as { type?: unknown }).type === WIDGET_MESSAGES[kind];
}

/**
 * O CSS do widget. Fica dentro de um Shadow DOM: as regras da página não chegam aqui, e estas não chegam à página.
 * `:host { all: initial }` corta também o que seria herdado (fonte, cor, alinhamento).
 */
export function widgetCss(position: WidgetPosition): string {
  const side = position === "left" ? "left" : "right";
  const { width, height } = WIDGET_PANEL;
  return `
:host { all: initial; }
.launcher, .panel { position: fixed; ${side}: 20px; z-index: 2147483000; box-sizing: border-box; }
.launcher {
  bottom: 20px; width: 64px; height: 64px; padding: 0; margin: 0; overflow: hidden;
  border: 0; border-radius: 50%; cursor: pointer; -webkit-tap-highlight-color: transparent;
  /* o Rosto da Lina oficial, num círculo com o anel verde; aberto, o X sobre o verde */
  background: var(--lina-face, none) center / cover no-repeat, #fffdf7;
  box-shadow: 0 0 0 3px #0b6b52, 0 10px 24px rgba(11, 107, 82, 0.35), 0 2px 6px rgba(28, 26, 22, 0.2);
  transition: transform 0.2s ease;
}
.launcher[aria-expanded="true"] { background: #0b6b52; }
.launcher:hover { transform: scale(1.06); }
.launcher:focus-visible { outline: 3px solid #0b6b52; outline-offset: 3px; }
.launcher svg { display: block; width: 100%; height: 100%; }
.launcher__open { transition: opacity 0.2s; }
.launcher__close { opacity: 0; transition: opacity 0.2s; }
.launcher[aria-expanded="true"] .launcher__open { opacity: 0; }
.launcher[aria-expanded="true"] .launcher__close { opacity: 1; }
.panel {
  bottom: 96px; width: ${width}px; height: ${height}px;
  max-width: calc(100vw - 40px); max-height: calc(100vh - 116px);
  overflow: hidden; border-radius: 18px; background: #ede8dd;
  box-shadow: 0 24px 60px rgba(28, 26, 22, 0.3), 0 0 0 1px rgba(28, 26, 22, 0.08);
}
.panel[hidden] { display: none; }
.panel iframe { display: block; width: 100%; height: 100%; border: 0; }
@media (max-width: ${WIDGET_FULLSCREEN_BELOW - 1}px) {
  .panel { top: 0; right: 0; bottom: 0; left: 0; width: auto; height: auto; max-width: none; max-height: none; border-radius: 0; }
  /* o botão redondo some só depois que o chat carregou e mostra o próprio "Fechar"; antes, é por ele que se fecha */
  .launcher--ready[aria-expanded="true"] { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .launcher, .launcher__open, .launcher__close { transition: none; }
}
`;
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Textos da página de exemplo da prévia. */
export interface PreviewTexts {
  site: string;
  title: string;
  text: string;
  button: string;
}

/**
 * A página de exemplo da prévia: um site qualquer com o código colado no fim. Ela pinta todo botão de rosa e troca a
 * fonte de tudo, de propósito, para mostrar que o widget não muda.
 */
export function previewPage(snippet: string, lang: Lang, texts: PreviewTexts): string {
  const t = { site: escapeHtml(texts.site), title: escapeHtml(texts.title), text: escapeHtml(texts.text), button: escapeHtml(texts.button) };
  return `<!doctype html>
<html lang="${lang === "pt" ? "pt-BR" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
* { font-family: Georgia, "Times New Roman", serif !important; }
body { margin: 0; background: #f4f6fb; color: #1d2433; }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; background: #1d2433; color: #fff; }
main { max-width: 520px; padding: 28px 20px; }
h1 { margin: 0 0 8px; font-size: 26px; }
p { margin: 0 0 18px; color: #4a5468; line-height: 1.5; }
button { padding: 10px 18px !important; border: 0 !important; border-radius: 0 !important; background: #ff5fa2 !important; color: #fff !important; font-size: 14px !important; }
.bar { height: 10px; margin: 12px 0; border-radius: 5px; background: #dfe3ee; }
</style>
</head>
<body>
<header><strong>${t.site}</strong><button type="button">${t.button}</button></header>
<main>
<h1>${t.title}</h1>
<p>${t.text}</p>
<button type="button">${t.button}</button>
<div class="bar" style="width: 92%"></div><div class="bar" style="width: 78%"></div><div class="bar" style="width: 85%"></div><div class="bar" style="width: 60%"></div>
</main>
${snippet}
</body>
</html>`;
}
