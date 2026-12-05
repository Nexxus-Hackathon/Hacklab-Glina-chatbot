import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Lang } from "@app/contract";
import { API_MODE, api } from "../api";
import { useI18n } from "../i18n";
import { CompliancePanel } from "./CompliancePanel";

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

/** O ícone de "Apagar conversas": uma lixeira. */
function TrashIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </svg>
  );
}

/**
 * O rodapé da mesa: o aviso de que tudo é fictício, o "Colocar no seu site" e o painel do compliance (os dois fora de
 * um iframe: `onEmbed` só chega fora dele), o "Apagar conversas" (`onClear`, só quando há conversa guardada), de onde
 * vêm os dados e o idioma. O painel abre por cima da página inteira.
 */
export function Footer({ onEmbed, onClear }: { onEmbed?: () => void; onClear?: () => void }) {
  const { t } = useI18n();
  const [compliance, setCompliance] = useState(false);
  const closeCompliance = useCallback(() => setCompliance(false), []);
  return (
    <footer className="footer">
      <span className="footer__disclaimer">{t.disclaimer}</span>
      {(onEmbed || onClear) && (
        <span className="footer__links">
          {onEmbed && (
            <>
              <button type="button" className="footer__link" onClick={onEmbed}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />
                </svg>
                {t.embedLink}
              </button>
              <button type="button" className="footer__link" onClick={() => setCompliance(true)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 20V10M12 20V4M19 20v-7" />
                </svg>
                {t.complianceLink}
              </button>
            </>
          )}
          {onClear && (
            <button type="button" className="footer__link" onClick={onClear}>
              <TrashIcon />
              {t.clearConversations}
            </button>
          )}
        </span>
      )}
      {compliance && <CompliancePanel onClose={closeCompliance} />}
      <span className="footer__tools">
        <StatusBadge />
        <LangToggle />
      </span>
    </footer>
  );
}

/**
 * OS TRÊS PONTINHOS do cabeçalho da conversa, que não tem rodapé: o placar do gabarito, o "Colocar no seu site" e o
 * painel do compliance (os dois fora de um iframe), o "Apagar conversas" (só quando há conversa guardada), o idioma,
 * de onde vêm os dados e o aviso de que tudo é fictício. Fecha com Esc, com um toque fora ou depois de escolher um
 * item. O painel do compliance é aberto daqui mesmo e fica por cima da página inteira, por isso o estado dele não
 * está no menu que fecha.
 */
export function MoreMenu({ onGabarito, onEmbed, onClear }: { onGabarito: () => void; onEmbed?: () => void; onClear?: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [compliance, setCompliance] = useState(false);
  const closeCompliance = useCallback(() => setCompliance(false), []);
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
            <>
              <button type="button" className="more__item" onClick={pick(onEmbed)}>
                {t.embedLink}
              </button>
              <button type="button" className="more__item" onClick={pick(() => setCompliance(true))}>
                {t.complianceLink}
              </button>
            </>
          )}
          {onClear && (
            <button type="button" className="more__item" onClick={pick(onClear)}>
              {t.clearConversations}
            </button>
          )}
          <div className="more__row">
            <span>{t.languageGroup}</span>
            <LangToggle />
          </div>
          <div className="more__row">
            <StatusBadge />
          </div>
          <p className="more__note">{t.disclaimer}</p>
        </div>
      )}
      {compliance && <CompliancePanel onClose={closeCompliance} />}
    </div>
  );
}
