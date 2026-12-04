import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Lang } from "@app/contract";
import { API_MODE, api } from "../api";
import { useI18n } from "../i18n";

const LANGS: Lang[] = ["pt", "en"];

/**
/** Diz de onde a tela está tirando os dados: é a primeira coisa a olhar quando algo parece errado na demo. */
function StatusBadge() {
  const { t } = useI18n();
  const health = useQuery({ queryKey: ["health"], queryFn: api.getHealth, refetchInterval: 30_000 });

  const mock = API_MODE === "mock";
  const text = mock ? t.modeMock : health.isError ? t.healthDown : !health.data ? t.modeHttp : `${t.modeHttp} · ${health.data.data === "postgres" ? t.storePostgres : t.storeMemory}`;
  const state = mock || (!health.isError && !health.data) ? "" : health.isError ? " badge--bad" : " badge--ok";
  return (
    <span className={`badge${state}`} role={state ? "status" : undefined}>
      {text}
    </span>
  );
}

function LangToggle() {
  const { t, lang, setLang } = useI18n();
  return (
    <span className="lang" role="group" aria-label={t.languageGroup}>
      {LANGS.map((code) => (
        <button key={code} type="button" className={`lang__option${code === lang ? " lang__option--active" : ""}`} aria-pressed={code === lang} onClick={() => setLang(code)}>
          {code.toUpperCase()}
        </button>
      ))}
    </span>
  );
}

/**
 * O rodapé da mesa: o aviso de que tudo é fictício, o "Colocar no seu site" (fora de um iframe), de onde vêm os
 * dados e o idioma. `compact` é o da conversa, no celular: só o aviso curto, numa linha; o resto fica no menu dos
 * três pontinhos do cabeçalho (MoreMenu).
 */
export function Footer({ compact = false, onEmbed }: { compact?: boolean; onEmbed?: () => void }) {
  const { t } = useI18n();
  if (compact) {
    return (
      <footer className="footer footer--compact">
        <span className="footer__disclaimer">{t.disclaimerShort}</span>
      </footer>
    );
  }
  return (
    <footer className="footer">
      <span className="footer__disclaimer">{t.disclaimer}</span>
      {onEmbed && (
        <span className="footer__links">
          <button type="button" className="link footer__link" onClick={onEmbed}>
            {t.embedLink}
          </button>
        </span>
      )}
      <span className="footer__tools">
        <StatusBadge />
        <LangToggle />
      </span>
    </footer>
  );
}

/**
 * OS TRÊS PONTINHOS do cabeçalho da conversa: o placar do gabarito, o "Colocar no seu site" (fora de um iframe), o
 * idioma e de onde vêm os dados. Fecha com Esc, com um toque fora ou depois de escolher um item.
 */
export function MoreMenu({ onGabarito, onEmbed }: { onGabarito: () => void; onEmbed?: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const pick = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div className="more" ref={root}>
      <button type="button" className="icon-button" aria-label={t.more} aria-expanded={open} aria-controls="more-panel" onClick={() => setOpen((was) => !was)}>
        <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <div id="more-panel" className="more__panel">
          <button type="button" className="more__item" onClick={pick(onGabarito)}>
            {t.gabaritoTitle}
          </button>
          {onEmbed && (
            <button type="button" className="more__item" onClick={pick(onEmbed)}>
              {t.embedLink}
            </button>
          )}
          <div className="more__row">
            <span>{t.languageGroup}</span>
            <LangToggle />
          </div>
          <div className="more__row">
            <StatusBadge />
          </div>
        </div>
      )}
    </div>
  );
}
