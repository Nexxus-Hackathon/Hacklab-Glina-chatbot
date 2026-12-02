import { useRef, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { DocumentSummary } from "@app/contract";
import { useI18n } from "../i18n";
import { kindsOf, phaseOf } from "../hooks/useConversation";
import type { Conversation } from "../hooks/useConversation";
import { useGaze } from "../hooks/useGaze";
import { useLinaPoke } from "../hooks/useLinaPoke";
import { angerLevel, linaLook } from "../lib/lina";
import { speech } from "../lib/speech";
import { AskForm, Feedback, Pills, Score, ShieldIcon } from "./Controls";
import { Footer } from "./Footer";
import { Lina } from "./Lina";
import { EmptyFolder, Folders, Sheet } from "./Papers";

/**
 * A MESA (web, 900 px ou mais). A Lina grande fala pelo balão à esquerda; a resposta escolhida fica aberta na mesa,
 * à direita, e as anteriores viram uma pilha de folhas no pé da mesa.
 */
export function DeskView({ conv, documents }: { conv: Conversation; documents: UseQueryResult<DocumentSummary[]> }) {
  const { t } = useI18n();
  const linaRef = useRef<HTMLDivElement>(null);
  const followed = useGaze(linaRef, true);
  const poke = useLinaPoke();
  const [hover, setHover] = useState(false);
  const [typing, setTyping] = useState(false);

  const turn = conv.selected;
  const phase = phaseOf(turn);
  const index = turn ? conv.turns.indexOf(turn) : -1;
  const anger = angerLevel(kindsOf(conv.turns), index);
  const look = linaLook({ poke: poke.mood, hover, typing, phase, trick: conv.trick });
  const said = speech(t, { phase, poke: poke.mood, happyCount: poke.happyCount, hover, typing, trick: conv.trick, question: turn?.question, anger });
  // procurando, ela olha para a mesa; digitando, para o campo lá embaixo à direita
  const gaze = phase === "searching" && !poke.mood ? { x: 0.3, y: 0.4 } : typing && !poke.mood ? { x: 0.75, y: 0.7 } : followed;
  const answer = turn?.status === "done" ? turn.answer : undefined;
  const pile = conv.turns.filter((other) => other.status === "done" && other.id !== turn?.id).slice(-6);

  return (
    <div className="desk-page">
      <header className="desk-page__header">
        <div className="desk-page__brand">
          <span className="brand">{t.appName}</span>
          {conv.trick ? <Score lina={conv.score} /> : <span className="desk-page__subtitle">· {t.deskSubtitle}</span>}
        </div>
        <Pills examples={conv.trick ? t.tricks : t.examples} active={turn?.question} busy={conv.pending} onPick={conv.send} />
      </header>

      <main className="desk-page__main">
        <section className="lina-col" aria-label={t.linaLabels.idle}>
          <div role="status" aria-live="polite" className={`bubble bubble--${said.tone}`} key={said.text}>
            {said.text}
          </div>
          {phase === "error" && turn && (
            <button type="button" className="retry" onClick={() => conv.retry(turn.id)}>
              {t.retry}
            </button>
          )}
          <div ref={linaRef}>
            <Lina
              size={150}
              halo
              look={look}
              gaze={gaze}
              label={`${t.linaLabels[look.mood]}. ${t.linaPoke}`}
              onPoke={poke.poke}
              onHover={setHover}
              presses={poke.presses}
              shakeKey={poke.mood ? poke.presses : index + 1}
            />
          </div>
          <p className="lina-col__hint">{t.linaHint}</p>
          <button type="button" className={`trick-toggle${conv.trick ? " trick-toggle--on" : ""}`} aria-pressed={conv.trick} onClick={() => conv.restart(conv.trick ? "normal" : "trick")}>
            <ShieldIcon />
            {conv.trick ? t.trickOff : t.trickOn}
          </button>
        </section>

        <div className="desk-col">
          <section className="desk" aria-label={t.desk}>
            {(phase === "idle" || phase === "error") && (
              <div className="desk__idle">
                {documents.data && <Folders documents={documents.data} motion="fan" />}
                {documents.isError ? (
                  <p className="desk__hint">
                    {t.documentsError}{" "}
                    <button type="button" className="link" onClick={() => documents.refetch()}>
                      {t.retry}
                    </button>
                  </p>
                ) : (
                  <p className="desk__hint">{t.deskIdle}</p>
                )}
              </div>
            )}

            {phase === "searching" && documents.data && (
              <div className="desk__search">
                <Folders documents={documents.data} motion="shuffle" />
              </div>
            )}

            {answer?.citations[0] && (phase === "answered" || phase === "refused") && (
              <div className="desk__answer" key={turn?.id}>
                <Sheet citation={answer.citations[0]} refused={phase === "refused"} />
                <div className="plain">
                  <span className="plain__label">{t.plain}</span>
                  <p className="plain__text">{answer.text}</p>
                  {answer.note && <p className="plain__note">{answer.note}</p>}
                  {turn && (
                    <Feedback
                      onDesk
                      value={conv.feedback[turn.id]}
                      sent={Boolean(conv.handedOff[turn.id])}
                      onRate={(v) => conv.rate(turn.id, v)}
                      onHuman={() => conv.handOff(turn.id)}
                    />
                  )}
                </div>
              </div>
            )}

            {answer && phase === "abstained" && (
              <div className="desk__answer" key={turn?.id}>
                <EmptyFolder reason={answer.text} note={answer.note} />
              </div>
            )}

            {pile.length > 0 && (
              <div className="pile">
                <p className="pile__title">
                  <strong>{t.pileTitle}</strong> · {t.pileHint}
                </p>
                <div className="pile__sheets">
                  {pile.map((old, i) => {
                    const kind = old.answer?.kind ?? "abstained";
                    return (
                      <button
                        key={old.id}
                        type="button"
                        className={`pile__sheet pile__sheet--${kind}`}
                        style={{ zIndex: i + 1, transform: `rotate(${[-4, 3, -2, 4, -3, 2][i % 6]}deg)` }}
                        aria-label={t.bringBack(old.question)}
                        onClick={() => conv.select(old.id)}
                      >
                        <span className="pile__tag">{t.pileTag[kind]}</span>
                        <span className="pile__question">{old.question}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
          <AskForm id="ask-desk" onSend={conv.send} busy={conv.pending} onTyping={setTyping} />
        </div>
      </main>
      <Footer />
    </div>
  );
}
