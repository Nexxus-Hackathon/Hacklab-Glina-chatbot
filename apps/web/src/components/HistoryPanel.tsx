import { useEffect, useRef } from "react";
import { useI18n } from "../i18n";
import type { Turn } from "../hooks/useConversation";
import { formatAsked } from "../lib/format";

/**
 * TODAS AS PERGUNTAS ANTERIORES, da mais nova para a mais antiga, por cima da mesa. Cada linha traz o tipo da
 * resposta, a pergunta inteira e quando ela foi feita; clicar traz a resposta de volta para a mesa. Esc fecha.
 */
export function HistoryPanel({ turns, onPick, onClose }: { turns: Turn[]; onPick: (id: string) => void; onClose: () => void }) {
  const { t, lang } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);

  // abre com o foco no título; ao fechar, o foco volta para o botão que abriu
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

  return (
    <section className="history" aria-labelledby="history-title">
      <header className="history__head">
        <h2 id="history-title" className="history__title" tabIndex={-1} ref={heading}>
          {t.pileTitle} <span className="history__count">{turns.length}</span>
        </h2>
        <button type="button" className="history__close" aria-label={t.historyClose} onClick={onClose}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <ol className="history__list">
        {[...turns].reverse().map((turn) => {
          const kind = turn.answer?.kind ?? "abstained";
          return (
            <li key={turn.id}>
              <button type="button" className={`history__item history__item--${kind}`} aria-label={t.bringBack(turn.question)} onClick={() => onPick(turn.id)}>
                <span className="history__tag">{t.pileTag[kind]}</span>
                <span className="history__question">{turn.question}</span>
                {turn.answer && (
                  <time className="history__when" dateTime={turn.answer.createdAt}>
                    {formatAsked(turn.answer.createdAt, lang)}
                  </time>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
