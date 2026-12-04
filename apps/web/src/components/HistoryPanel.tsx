import { useI18n } from "../i18n";
import { phaseOf } from "../hooks/useConversation";
import type { Turn } from "../hooks/useConversation";
import { formatAsked } from "../lib/format";
import type { Thread } from "../lib/threads";

/**
 * AS PERGUNTAS ANTERIORES, numa barra à direita da mesa, juntas por conversa, da conversa mais nova para a mais
 * antiga. O botão de menu abre e fecha a barra; fechada, ele mostra quantas perguntas há. A conversa aberta fica
 * marcada no lugar dela, com as perguntas dela por dentro e a que está na mesa em destaque: clicar numa pergunta leva
 * a mesa até a resposta. Clicar em outra conversa abre a última resposta dela, e o que for perguntado depois entra
 * nessa conversa. "Nova conversa" começa outra, e as anteriores continuam na lista.
 */
export function HistoryPanel({
  threads,
  current,
  onDesk,
  open,
  onToggle,
  onPick,
  onNew,
}: {
  threads: Thread<Turn>[];
  /** A conversa aberta. */
  current: string;
  /** A pergunta que está na mesa. */
  onDesk: string | undefined;
  open: boolean;
  onToggle: () => void;
  onPick: (id: string) => void;
  onNew: () => void;
}) {
  const { t, lang } = useI18n();
  const started = threads.filter((thread) => thread.turns.length > 0);
  const asked = started.reduce((count, thread) => count + thread.turns.length, 0);
  // conversa aberta ainda sem pergunta: não há por que começar outra
  const fresh = !started.some((thread) => thread.id === current);
  return (
    <aside className={`side${open ? " side--open" : ""}`} aria-label={t.pileTitle}>
      <button type="button" className="side__toggle" aria-expanded={open} aria-controls="history-panel" aria-label={open ? t.historyClose : t.historyOpen} title={open ? t.historyClose : t.historyOpen} onClick={onToggle}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        {!open && asked > 0 && <span className="side__badge">{asked}</span>}
      </button>
      {open && (
        <div id="history-panel" className="side__panel">
          <h2 className="side__title">
            {t.pileTitle} {asked > 0 && <span className="history__count">{asked}</span>}
          </h2>
          {started.length === 0 ? (
            <p className="side__empty">{t.historyEmpty}</p>
          ) : (
            <>
              <button type="button" className="side__new" disabled={fresh} onClick={onNew}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                {t.threadNew}
              </button>
              <ol className="history__list">
                {threads.map((thread) => {
                  const first = thread.turns[0];
                  const last = thread.turns[thread.turns.length - 1];
                  if (thread.id === current) {
                    return (
                      <li key={thread.id} className="thread thread--on" aria-current="true">
                        <span className="thread__head">
                          <span className="thread__here">{t.threadHere}</span>
                          {thread.turns.length > 0 && <span className="thread__size">{t.threadSize(thread.turns.length)}</span>}
                        </span>
                        {thread.turns.length === 0 ? (
                          <p className="thread__empty">{t.threadEmpty}</p>
                        ) : (
                          <ol className="thread__turns">
                            {thread.turns.map((turn, index) => (
                              <li key={turn.id}>
                                <button
                                  type="button"
                                  className={`thread__turn thread__turn--${phaseOf(turn)}${turn.id === onDesk ? " thread__turn--on" : ""}`}
                                  aria-current={turn.id === onDesk ? "true" : undefined}
                                  aria-label={t.bringBack(turn.question)}
                                  onClick={() => onPick(turn.id)}
                                >
                                  <span className="thread__n">{index + 1}</span>
                                  <span className="thread__q">{turn.question}</span>
                                  {turn.id === onDesk && <span className="thread__mark">{t.threadOnDesk}</span>}
                                </button>
                              </li>
                            ))}
                          </ol>
                        )}
                      </li>
                    );
                  }
                  if (!first || !last) return null;
                  return (
                    <li key={thread.id}>
                      <button type="button" className="thread" aria-label={t.threadOpen(first.question)} onClick={() => onPick(last.id)}>
                        <span className="thread__head">
                          <span className="thread__size">{t.threadSize(thread.turns.length)}</span>
                          {last.answer && (
                            <time className="history__when" dateTime={last.answer.createdAt}>
                              {formatAsked(last.answer.createdAt, lang)}
                            </time>
                          )}
                        </span>
                        <span className="history__question">{first.question}</span>
                        <span className="thread__kinds" aria-hidden="true">
                          {thread.turns.map((turn) => (
                            <span key={turn.id} className={`thread__kind thread__kind--${phaseOf(turn)}`} />
                          ))}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
