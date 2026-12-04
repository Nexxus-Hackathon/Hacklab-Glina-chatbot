import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { previewPage, widgetSnippet } from "../lib/widget";

/** A página "Colocar no seu site": aberta ou não. Não existe dentro de um iframe. */
export interface EmbedPage {
  open: boolean;
  show(): void;
  close(): void;
}

/** Endereço de onde esta Lina está sendo servida, terminado em /: é dali que o widget.js sai. */
const appUrl = () => new URL(import.meta.env.BASE_URL, window.location.origin).href;

/**
 * A PÁGINA "COLOCAR NO SEU SITE". O código de uma linha, o botão de copiar, as opções e uma prévia: uma página de
 * exemplo com o mesmo código colado, carregando o widget.js de verdade. Esc fecha.
 */
export function EmbedPanel({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const code = useRef<HTMLElement>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "selected">("idle");
  const snippet = useMemo(() => widgetSnippet(appUrl()), []);
  const preview = useMemo(() => previewPage(snippet, lang, t.embedSample), [snippet, lang, t.embedSample]);

  // abre com o foco no título; ao fechar, o foco volta para onde estava (o link ou o botão que abriu)
  useEffect(() => {
    const before = document.activeElement;
    heading.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (copy === "idle") return;
    const timer = setTimeout(() => setCopy("idle"), 2500);
    return () => clearTimeout(timer);
  }, [copy]);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopy("copied");
    } catch {
      // sem acesso à área de transferência (página em http, permissão negada): o código fica selecionado
      const node = code.current;
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setCopy("selected");
    }
  }

  return (
    <section className="embed" aria-labelledby="embed-title">
      <header className="embed__head">
        <h2 id="embed-title" className="embed__title" tabIndex={-1} ref={heading}>
          {t.embedTitle}
        </h2>
        <button type="button" className="embed__close" aria-label={t.embedClose} onClick={onClose}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      {/* na mesa larga, o texto fica numa coluna e a prévia na outra, inteira, sem rolar dentro do painel */}
      <div className="embed__info">
        <p className="embed__intro">{t.embedIntro}</p>

        <div className="embed__code" role="group" aria-label={t.embedCodeLabel}>
          <code ref={code}>{snippet}</code>
          <button type="button" className="embed__copy" onClick={copyCode}>
            {copy === "copied" ? t.embedCopied : t.embedCopy}
          </button>
        </div>
        <p className="embed__status" role="status">
          {copy === "copied" ? t.embedCopied : copy === "selected" ? t.embedCopyFailed : ""}
        </p>

        <dl className="embed__options">
          <dt className="embed__options-title">{t.embedOptions}</dt>
          <dd>
            <code>data-position="left"</code> {t.embedOptionLeft}
          </dd>
          <dd>
            <code>data-lang="en"</code> {t.embedOptionLang}
          </dd>
        </dl>
      </div>

      <div className="embed__demo">
        <p className="embed__preview-label">{t.embedPreview}</p>
        <iframe className="embed__preview" title={t.embedPreviewFrame} srcDoc={preview} allow="microphone; autoplay; clipboard-write" />
      </div>
    </section>
  );
}
