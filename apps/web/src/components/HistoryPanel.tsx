import { useI18n } from "../i18n";
import type { Turn } from "../hooks/useConversation";
import { formatAsked } from "../lib/format";

/**
 * AS PERGUNTAS ANTERIORES, numa barra à direita da mesa, da mais nova para a mais antiga. O botão de menu abre e
 * fecha a barra; fechada, ele mostra quantas perguntas há. Cada linha traz o tipo da resposta, a pergunta inteira e
 * quando ela foi feita; clicar traz a resposta de volta para a mesa.
 */
export function HistoryPanel({ turns, open, onToggle, onPick }: { turns: Turn[]; open: boolean; onToggle: () => void; onPick: (id: string) => void }) {
  const { t, lang } = useI18n();
  return (
    <aside className={`side${open ? " side--open" : ""}`} aria-label={t.pileTitle}>
      <button type="button" className="side__toggle" aria-expanded={open} aria-controls="history-panel" aria-label={open ? t.historyClose : t.historyOpen} title={open ? t.historyClose : t.historyOpen} onClick={onToggle}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        {!open && turns.length > 0 && <span className="side__badge">{turns.length}</span>}
      </button>
      {open && (
        <div id="history-panel" className="side__panel">
          <h2 className="side__title">
            {t.pileTitle} {turns.length > 0 && <span className="history__count">{turns.length}</span>}
          </h2>
          {turns.length === 0 ? (
            <p className="side__empty">{t.historyEmpty}</p>
          ) : (
            <ol className="history__list">
              {[...turns].reverse().map((turn) => {
                const kind = turn.answer?.kind ?? "abstained";
                return (
                  <li key={turn.id}>
                    <button type="button" className={`history__item history__item--${kind}`} aria-label={t.bringBack(turn.question)} onClick={() => onPick(turn.id)}>
                      <span className="history__meta">
                        <span className="history__tag">{t.pileTag[kind]}</span>
                        {turn.answer && (
                          <time className="history__when" dateTime={turn.answer.createdAt}>
                            {formatAsked(turn.answer.createdAt, lang)}
                          </time>
                        )}
                      </span>
                      <span className="history__question">{turn.question}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </aside>
  );
}
