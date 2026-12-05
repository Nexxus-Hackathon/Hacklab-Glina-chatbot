import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Lang } from "@app/contract";
import { API_MODE, api } from "../api";
import { useI18n } from "../i18n";
import { CompliancePanel } from "./CompliancePanel";

const LANGS: Lang[] = ["pt", "en"];

/** O repositório do projeto, para o ícone do GitHub. */
const REPO_URL = "https://github.com/Nexxus-Hackathon/Hacklab-Glina-chatbot";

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

/** "Refazer o tour": uma bússola, ao lado do idioma. */
function TourButton({ onTour }: { onTour: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="tools__button" aria-label={t.tour.redo} title={t.tour.redo} onClick={onTour}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M15.5 8.5l-2 5-5 2 2-5z" />
      </svg>
    </button>
  );
}

/** O código no GitHub, numa aba nova, ao lado do botão do tour. */
function GitHubLink() {
  const { t } = useI18n();
  return (
    <a className="tools__button" href={REPO_URL} target="_blank" rel="noreferrer noopener" aria-label={t.tour.github} title={t.tour.github}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
      </svg>
    </a>
  );
}

/** Os dois ícones à direita do idioma: refazer o tour e o código no GitHub. */
function Tools({ onTour }: { onTour: () => void }) {
  return (
    <span className="tools">
      <TourButton onTour={onTour} />
      <GitHubLink />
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
 * vêm os dados, o idioma e, à direita dele, o "Refazer o tour" (`onTour`) e o código no GitHub. O painel abre por
 * cima da página inteira.
 */
export function Footer({ onEmbed, onClear, onTour }: { onEmbed?: () => void; onClear?: () => void; onTour: () => void }) {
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
              <button type="button" className="footer__link footer__link--embed" onClick={onEmbed}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />
                </svg>
                {t.embedLink}
              </button>
              <button type="button" className="footer__link footer__link--compliance" onClick={() => setCompliance(true)}>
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
        <Tools onTour={onTour} />
      </span>
    </footer>
  );
}

/**
 * OS TRÊS PONTINHOS do cabeçalho da conversa, que não tem rodapé: o placar do gabarito, o "Colocar no seu site" e o
 * painel do compliance (os dois fora de um iframe), o "Apagar conversas" (só quando há conversa guardada), o idioma
 * com o "Refazer o tour" e o GitHub ao lado, de onde vêm os dados e o aviso de que tudo é fictício. Fecha com Esc,
 * com um toque fora ou depois de escolher um item. O painel do compliance é aberto daqui mesmo e fica por cima da página inteira, por isso o estado dele não
 * está no menu que fecha.
 */
export function MoreMenu({ onGabarito, onEmbed, onClear, onTour }: { onGabarito: () => void; onEmbed?: () => void; onClear?: () => void; onTour: () => void }) {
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
            <span className="more__tools">
              <LangToggle />
              <Tools onTour={pick(onTour)} />
            </span>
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
