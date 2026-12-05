import { useCallback, useEffect, useRef, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { Citation, DocumentSummary } from "@app/contract";
import { useI18n } from "../i18n";
import { kindsOf, phaseOf } from "../hooks/useConversation";
import type { Conversation, Turn } from "../hooks/useConversation";
import type { Gabarito } from "../hooks/useGabarito";
import { useGaze } from "../hooks/useGaze";
import { useLinaPoke } from "../hooks/useLinaPoke";
import type { Speaker } from "../hooks/useVoice";
import { angerLevel, linaLook, topicOf } from "../lib/lina";
import { abstainedBadge } from "../lib/support";
import type { Look } from "../lib/lina";
import { answerAsText } from "../lib/source";
import { spokenText } from "../lib/voice";
import { AskForm, CopyButton, Feedback, ListenButton, Pills, Score, ShieldIcon } from "./Controls";
import { DocumentPanel } from "./DocumentPanel";
import type { ReaderTarget } from "./DocumentPanel";
import { EmbedPanel } from "./EmbedPanel";
import type { EmbedPage } from "./EmbedPanel";
import { MoreMenu } from "./Footer";
import { GabaritoPanel } from "./GabaritoPanel";
import { Lina } from "./Lina";
import { EmptyFolder, Sheet, Timeline } from "./Papers";
import { Calc, Trace } from "./Proof";

/**
 * A CONVERSA (celular e iframe, abaixo de 900 px). Perguntas e respostas em sequência; cada resposta traz as suas
 * folhas dentro, uma embaixo da outra, numa mesa pequena. A Lina do topo mostra o humor da última resposta e também aceita cliques.
 * Aberta pelo widget, ganha o botão de fechar (`onClose`).
 */
export function ChatView({
  conv,
  documents,
  embedded,
  gab,
  speaker,
  embed,
  hush,
  onClose,
  onTour,
}: {
  conv: Conversation;
  documents: UseQueryResult<DocumentSummary[]>;
  embedded: boolean;
  gab: Gabarito;
  speaker: Speaker;
  embed: EmbedPage | null;
  /** Muda quando o microfone precisa parar sem enviar nada (o chat do widget fechou). */
  hush: number;
  onClose?: () => void;
  /** O "Refazer o tour" do menu dos três pontinhos. */
  onTour: () => void;
}) {
  const { t } = useI18n();
  // o documento aberto para leitura por cima da conversa ("Ver no documento inteiro" numa folha)
  const [reader, setReader] = useState<ReaderTarget | null>(null);
  const closeReader = useCallback(() => setReader(null), []);
  const openCited = useCallback((citation: Citation) => setReader({ id: citation.documentId, section: citation.section }), []);
  const otherPanel = gab.open || Boolean(embed?.open);
  useEffect(() => {
    if (otherPanel) setReader(null);
  }, [otherPanel]);
  const welcomeRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const followed = useGaze(welcomeRef, true);
  const poke = useLinaPoke();
  const [hover, setHover] = useState(false);
  const [typing, setTyping] = useState(false);
  const [listening, setListening] = useState(false);

  const kinds = kindsOf(conv.turns);
  const last = conv.turns[conv.turns.length - 1];
  const headLook = linaLook({ poke: poke.mood, hover, typing: false, phase: phaseOf(last), trick: conv.trick, gabarito: gab.status, listening, anger: angerLevel(kinds, conv.turns.length - 1), topic: topicOf(last?.answer?.citations) });
  const welcomeLook = linaLook({ poke: poke.mood, hover, typing, phase: "idle", trick: conv.trick, listening });
  const caption = poke.mood
    ? poke.mood === "happy"
      ? t.say.poke.happy[(poke.happyCount - 1) % t.say.poke.happy.length]
      : t.say.poke[poke.mood]
    : listening
      ? t.say.listening
      : typing
      ? t.caption.listening
      : hover
        ? t.say.hover
        : conv.trick
          ? t.caption.idleTrick
          : t.caption.idle;

  // Pergunta nova: rola até o fim. Resposta que chegou: rola até o começo dela, não até o fim da folha.
  const signature = conv.turns.map((turn) => `${turn.id}:${turn.status}`).join(",");
  const previous = useRef("");
  useEffect(() => {
    const thread = threadRef.current;
    const before = previous.current;
    previous.current = signature;
    if (!thread || before === signature) return;
    if (!conv.turns.length) thread.scrollTop = 0;
    else if (signature.split(",").length > before.split(",").filter(Boolean).length) thread.scrollTop = thread.scrollHeight;
    else {
      const settled = conv.turns.find((turn) => before.includes(`${turn.id}:pending`) && turn.status !== "pending");
      const el = settled && thread.querySelector<HTMLElement>(`[data-turn="${settled.id}"]`);
      if (el) thread.scrollTop = Math.max(0, el.offsetTop - 8);
    }
  }, [signature, conv.turns]);

  return (
    <div className={`chat-page${embedded ? " chat-page--embedded" : ""}`}>
      <header className="chat-page__header">
        <Lina
          size={40}
          look={headLook}
          label={`${t.linaLabels[headLook.mood]}. ${t.linaPoke}`}
          onPoke={poke.poke}
          onHover={setHover}
          presses={poke.presses}
          shakeKey={poke.mood ? poke.presses : conv.turns.length}
        />
        <div className="chat-page__brand">
          <span className="brand brand--small">{t.appName}</span>
          {conv.trick ? <Score lina={conv.score} small /> : <span className="chat-page__subtitle">{t.chatSubtitle}</span>}
        </div>
        <button type="button" className="icon-button chat-page__new" aria-label={t.threadNew} onClick={conv.newThread}>
          <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button
          type="button"
          className={`icon-button icon-button--trick${conv.trick ? " icon-button--on" : ""}`}
          aria-label={conv.trick ? t.trickOff : t.trickOn}
          aria-pressed={conv.trick}
          onClick={() => conv.setMode(conv.trick ? "normal" : "trick")}
        >
          <ShieldIcon />
        </button>
        <MoreMenu onGabarito={gab.done ? gab.show : gab.start} onEmbed={embed?.show} onClear={conv.turns.length ? conv.clear : undefined} onTour={onTour} />
        {onClose && (
          <button type="button" className="icon-button" aria-label={t.widgetClose} onClick={onClose}>
            <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        )}
      </header>

      <div className="chat-page__thread" ref={threadRef}>
        {conv.turns.length === 0 && (
          <div className="welcome">
            <div ref={welcomeRef} className="welcome__figure">
              <Lina
                size={embedded ? 72 : 100}
                halo
                look={welcomeLook}
                gaze={(typing || listening) && !poke.mood ? { x: 0, y: 0.9 } : followed}
                label={`${t.linaLabels[welcomeLook.mood]}. ${t.linaPoke}`}
                onPoke={poke.poke}
                onHover={setHover}
                presses={poke.presses}
                shakeKey={poke.presses}
              />
            </div>
            <p className="welcome__caption" role="status" aria-live="polite" key={caption}>
              {caption}
            </p>
            <h1 className="welcome__title">{conv.trick ? t.welcome.trickTitle : t.welcome.title}</h1>
            <p className="welcome__text">{conv.trick ? t.welcome.trickText : t.welcome.text}</p>
            <div className="welcome__examples">
              {(conv.trick ? t.tricks : t.examples).map((ex) => (
                <button key={ex.label} type="button" className={`example${ex.tricky ? " example--tricky" : ""}`} onClick={() => conv.send(ex.question)}>
                  {ex.question}
                </button>
              ))}
            </div>
          </div>
        )}

        {conv.turns.map((turn, i) => (
          <ChatTurn key={turn.id} turn={turn} conv={conv} anger={angerLevel(kinds, i)} documents={documents.data} speaker={speaker} onOpen={openCited} />
        ))}
      </div>

      <div className="chat-page__bottom">
        {conv.turns.length > 0 && <Pills className="pills--scroll" examples={conv.trick ? t.tricks : t.examples} busy={conv.pending} onPick={conv.send} />}
        <AskForm id="ask-chat" onSend={conv.send} busy={conv.pending} onTyping={setTyping} onListening={setListening} onListenStart={speaker.stop} hush={hush} />
      </div>

      {embed?.open ? (
        <div className="chat-page__overlay">
          <EmbedPanel onClose={embed.close} />
        </div>
      ) : (
        gab.open ? (
          <div className="chat-page__overlay">
            <GabaritoPanel gab={gab} />
          </div>
        ) : (
          reader &&
          documents.data && (
            <div className="chat-page__overlay">
              <DocumentPanel target={reader} documents={documents.data} onPick={setReader} onClose={closeReader} />
            </div>
          )
        )
      )}
    </div>
  );
}

function ChatTurn({
  turn,
  conv,
  anger,
  documents,
  speaker,
  onOpen,
}: {
  turn: Turn;
  conv: Conversation;
  anger: number;
  documents?: DocumentSummary[];
  speaker: Speaker;
  onOpen: (citation: Citation) => void;
}) {
  const { t, lang } = useI18n();
  const phase = phaseOf(turn);
  const answer = turn.answer;
  const look: Look =
    phase === "searching" ? { mood: "thinking", tone: conv.trick ? "blue" : "green", motion: "none" } : linaLook({ poke: null, hover: false, typing: false, phase, trick: conv.trick });
  const handoff = conv.handoffOf(turn.id);
  // "não sei" só diz "Encaminhado a uma pessoa" quando o atendimento foi registrado (uma data que não existe não é)
  const badge =
    answer?.kind === "refused"
      ? t.badgeRefused[Math.max(1, anger) - 1]
      : answer?.kind === "abstained"
        ? abstainedBadge(handoff) === "handedOff"
          ? t.badge.abstained
          : t.badgeNoSource
        : answer
          ? t.badge[answer.kind]
          : "";

  return (
    <div className="turn" data-turn={turn.id}>
      <p className="turn__question">{turn.question}</p>
      <div className="turn__lina">
        <Lina size={28} look={look} label={t.linaLabels[look.mood]} pulsing={phase === "searching"} shakeKey={1} />
        <div className="turn__body">
          {phase === "searching" && (
            <div className="thinking">
              <span className="thinking__line">
                <span className="dot" />
                <span className="dot dot--2" />
                <span className="dot dot--3" />
                {t.thinking}
              </span>
              {documents && (
                <span className="thinking__tags">
                  {documents.map((doc, i) => (
                    <span key={doc.id} className="thinking__tag" style={{ animationDelay: `${i * 0.1}s` }}>
                      {doc.title} {doc.version}
                    </span>
                  ))}
                </span>
              )}
            </div>
          )}
          {phase === "error" && (
            <div className="turn__error">
              <p>{turn.limited ? t.say.tooMany : t.say.error}</p>
              <button type="button" className="link" onClick={() => conv.retry(turn.id)}>
                {t.retry}
              </button>
            </div>
          )}
          {answer && (
            <div className="turn__answer">
              <span className={`turn__badge turn__badge--${answer.kind}`}>{badge}</span>
              {/* em "não sei", o motivo já aparece na pasta vazia logo abaixo */}
              {answer.kind !== "abstained" && <p className="turn__text">{answer.text}</p>}
              {answer.calculation && <Calc calculation={answer.calculation} />}
              {answer.note && <p className="turn__note">{answer.note}</p>}
              {answer.timeline && <Timeline steps={answer.timeline} compact />}
            </div>
          )}
        </div>
      </div>
      {answer && answer.citations.length > 0 && answer.kind !== "abstained" && (
        <section className="mini-desk" aria-label={t.desk}>
          {answer.citations.map((citation) => (
            <Sheet key={`${citation.documentId}#${citation.section}`} citation={citation} refused={answer.kind === "refused"} compact onOpen={onOpen} />
          ))}
        </section>
      )}
      {answer?.kind === "abstained" && (
        <section className="mini-desk" aria-label={t.desk}>
          <EmptyFolder reason={answer.text} compact protocol={answer.handoff?.protocol} basis={answer.basis} conflict={Boolean(answer.conflict)} sides={answer.conflict?.sides} />
        </section>
      )}
      {answer && (
        <Feedback
          value={conv.feedback[turn.id]}
          handoff={handoff}
          onRate={(v) => conv.rate(turn.id, v)}
          onHuman={() => conv.handOff(turn.id)}
        >
          <ListenButton speaker={speaker} id={turn.id} text={spokenText(answer)} />
          <CopyButton text={answerAsText(t, answer, lang)} />
        </Feedback>
      )}
      {answer && <Trace meta={answer.meta} />}
    </div>
  );
}
