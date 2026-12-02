import { widgetTexts } from "../i18n/widget";
import { isWidgetMessage, widgetCss, widgetFrameUrl, widgetLang, widgetMessage, widgetOptions } from "../lib/widget";

/**
 * O WIDGET.JS, que roda no site de quem colou `<script src="…/widget.js" defer></script>`. Põe a Lina redonda no
 * canto da página; um clique abre o chat (a conversa, num iframe com a própria Lina), outro clique ou Esc fecha.
 *
 * Tudo fica dentro de um Shadow DOM: o CSS da página não chega aqui, e o daqui não chega à página. O arquivo não
 * exporta nada, para não criar variável global no site de ninguém. O vite.config.ts o constrói à parte, num arquivo só.
 */

const LAUNCHER_SVG = `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
<g class="launcher__open"><g class="launcher__eyes" fill="#fff"><rect x="21.5" y="25" width="6" height="14" rx="3"/><rect x="36.5" y="25" width="6" height="14" rx="3"/></g></g>
<g class="launcher__close" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"><path d="M25 25l14 14M39 25L25 39"/></g>
</svg>`;

function mountWidget(script: HTMLScriptElement): void {
  // o código colado duas vezes não põe duas Linas
  if (document.querySelector("lina-widget")) return;

  const options = widgetOptions({ position: script.dataset.position, lang: script.dataset.lang });
  const texts = widgetTexts[widgetLang(options.lang, document.documentElement.lang, navigator.language)];
  const frameUrl = widgetFrameUrl(script.src, options.lang);
  const frameOrigin = new URL(frameUrl).origin;

  // A peça na página não ocupa espaço nem herda nada; o !important do atributo ganha de qualquer regra da página.
  const host = document.createElement("lina-widget");
  host.setAttribute("style", "all: initial !important; display: contents !important;");
  const root = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = widgetCss(options.position);

  const panel = document.createElement("div");
  panel.className = "panel";
  panel.id = "lina-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", texts.dialog);

  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.className = "launcher";
  launcher.setAttribute("aria-controls", "lina-panel");
  launcher.innerHTML = LAUNCHER_SVG;

  root.append(style, panel, launcher);

  // O chat só carrega no primeiro clique, e depois fica: fechar e abrir de novo não perde a conversa.
  let frame: HTMLIFrameElement | null = null;
  const isOpen = () => !panel.hidden;

  function show(open: boolean) {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    launcher.setAttribute("aria-label", open ? texts.close : texts.open);
  }

  function open() {
    if (!frame) {
      frame = document.createElement("iframe");
      frame.src = frameUrl;
      frame.title = texts.frame;
      // o microfone, para a pergunta falada; o som, para o "Ouvir"
      frame.allow = "microphone; autoplay; clipboard-write";
      panel.append(frame);
    }
    show(true);
    frame.focus();
  }

  function close() {
    const focusInside = root.activeElement === frame;
    show(false);
    if (focusInside) launcher.focus();
    // o iframe escondido continua vivo: o chat precisa saber que fechou para calar a leitura e o microfone
    frame?.contentWindow?.postMessage(widgetMessage("hidden"), frameOrigin);
  }

  show(false);
  launcher.addEventListener("click", () => (isOpen() ? close() : open()));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen()) close();
  });
  // Com o foco dentro do chat, o Esc e o "Fechar" chegam por mensagem: só vale a que vem do nosso iframe. O "pronto"
  // diz que o chat carregou com o próprio "Fechar": em tela cheia, só então o botão redondo sai da frente.
  window.addEventListener("message", (event) => {
    if (!frame || event.source !== frame.contentWindow || event.origin !== frameOrigin) return;
    if (isWidgetMessage(event.data, "close")) close();
    else if (isWidgetMessage(event.data, "ready")) launcher.classList.add("launcher--ready");
  });

  // No <html>, e não no <body>: um transform ou filter no body mudaria a referência do position: fixed, e há sites
  // que trocam o body inteiro a cada navegação.
  document.documentElement.append(host);
}

const script = document.currentScript;
if (script instanceof HTMLScriptElement) {
  // o idioma da página (<html lang>) só é certo depois de o documento ser lido
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => mountWidget(script), { once: true });
  else mountWidget(script);
}
