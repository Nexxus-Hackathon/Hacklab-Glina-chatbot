import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import type { Answer, Citation, DocumentSummary } from "@app/contract";
import { useI18n } from "../i18n";
import { kindsOf, phaseOf } from "../hooks/useConversation";
import type { Conversation } from "../hooks/useConversation";
import type { Gabarito } from "../hooks/useGabarito";
import { useGaze } from "../hooks/useGaze";
import type { Gaze } from "../hooks/useGaze";
import { useLinaPoke } from "../hooks/useLinaPoke";
import type { Speaker } from "../hooks/useVoice";
import { DESK_LINA_MAX, deskFit, deskFitMax, deskLinaMax, deskLinaSize } from "../lib/layout";
import { angerLevel, linaLook, topicOf } from "../lib/lina";
import { meshEnabled } from "../lib/rig";
import { sceneOf } from "../lib/scene";
import { answerAsText } from "../lib/source";
import { speech } from "../lib/speech";
import { spokenText } from "../lib/voice";
import { AskForm, CopyButton, Feedback, ListenButton, Pills, Score, ShieldIcon } from "./Controls";
import { DocumentPanel } from "./DocumentPanel";
import type { ReaderTarget } from "./DocumentPanel";
import { EmbedPanel } from "./EmbedPanel";
import type { EmbedPage } from "./EmbedPanel";
import { Footer } from "./Footer";
import { GabaritoCard, GabaritoPanel } from "./GabaritoPanel";
import { HistoryPanel } from "./HistoryPanel";
import { Lina } from "./Lina";
import type { LinaHandle } from "./Lina";
import { LinaScene } from "./LinaScene";
import { EmptyFolder, Folders, SheetStack, Timeline } from "./Papers";
import { Calc, Sources, Trace } from "./Proof";

/** `VITE_LINA_MESH=on` desenha a Lina da mesa em malha (WebGL). Sem isso, ela é a pilha de camadas rígidas do kit. */
const LINA_MESH = meshEnabled(import.meta.env.VITE_LINA_MESH);

/**
 * A MESA (web, 900 px ou mais). No cabeçalho, só o nome e o "Tente me enganar"; as perguntas de exemplo ficam logo
 * acima do campo. A Lina grande fala pelo balão à esquerda; a resposta escolhida fica aberta na mesa,
 * à direita, com as folhas de cada trecho empilhadas, e as anteriores viram uma pilha no pé da mesa. O placar do
 * gabarito e o "Colocar no seu site" abrem por cima da mesa. A página tem a altura da janela e não rola: resposta
 * comprida rola dentro da mesa, com as perguntas anteriores sempre à vista no pé dela, e em janela baixa a Lina encolhe. Em cada resposta a Lina faz uma cena na mesa (LinaScene).
 */
export function DeskView({
  conv,
  documents,
  gab,
  speaker,
  embed,
  hush,
}: {
  conv: Conversation;
  documents: UseQueryResult<DocumentSummary[]>;
  gab: Gabarito;
  speaker: Speaker;
  embed: EmbedPage | null;
  /** Muda quando o microfone precisa parar sem enviar nada. */
  hush: number;
}) {
  const { t, lang } = useI18n();
  const linaRef = useRef<HTMLDivElement>(null);
  const linaHandle = useRef<LinaHandle>(null);
  const columnRef = useRef<HTMLElement>(null);
  const [linaSize, setLinaSize] = useState(DESK_LINA_MAX);
  // a Lina ocupa a altura que sobra na coluna dela: mede depois de cada desenho (o balão muda, o "Tentar de novo"
  // aparece) e quando a janela muda de tamanho
  const fitLina = useCallback(() => {
    const column = columnRef.current;
    const frame = linaRef.current;
    const last = column?.lastElementChild;
    if (!column || !frame || !last) return;
    const content = last.getBoundingClientRect().bottom - column.getBoundingClientRect().top + column.scrollTop;
    setLinaSize(deskLinaSize(column.clientHeight - (content - frame.offsetHeight), deskLinaMax(window.innerWidth)));
  }, []);
  // a resposta encolhe para caber na mesa sem rolar e, em mesa larga, cresce para ocupá-la: procura a maior escala
  // em que cabe, medindo a cada tentativa
  const deskRef = useRef<HTMLDivElement>(null);
  const fitDesk = useCallback(() => {
    const desk = deskRef.current;
    if (!desk) return;
    const fits = (scale: number) => {
      desk.style.setProperty("--fit", String(scale));
      return desk.scrollHeight <= desk.clientHeight;
    };
    desk.style.setProperty("--fit", String(deskFit(fits, deskFitMax(desk.clientWidth))));
  }, []);
  const fitAll = useCallback(() => {
    fitLina();
    fitDesk();
  }, [fitLina, fitDesk]);
  useLayoutEffect(fitAll);
  useEffect(() => {
    window.addEventListener("resize", fitAll);
    return () => window.removeEventListener("resize", fitAll);
  }, [fitAll]);
  // folha que ainda está caindo na mesa conta na altura medida: mede de novo quando cada animação termina
  useEffect(() => {
    const desk = deskRef.current;
    if (!desk) return;
    desk.addEventListener("animationend", fitDesk);
    return () => desk.removeEventListener("animationend", fitDesk);
  }, [fitDesk]);
  const [historyOpen, setHistoryOpen] = useState(false);
  // o documento aberto para leitura por cima da mesa (uma pasta clicada, ou "Ver no documento inteiro" numa folha)
  const [reader, setReader] = useState<ReaderTarget | null>(null);
  const closeReader = useCallback(() => setReader(null), []);
  const openCited = useCallback((citation: Citation) => setReader({ id: citation.documentId, section: citation.section }), []);
  const openFolder = useCallback((id: string) => setReader({ id }), []);
  const [sceneGaze, setSceneGaze] = useState<Gaze | null>(null);
  const followed = useGaze(linaRef, true);
  const poke = useLinaPoke();
  const [hover, setHover] = useState(false);
  const [typing, setTyping] = useState(false);
  const [listening, setListening] = useState(false);

  const turn = conv.selected;
  const phase = phaseOf(turn);
  const index = turn ? conv.turns.indexOf(turn) : -1;
  const anger = angerLevel(kindsOf(conv.turns), index);
  const look = linaLook({ poke: poke.mood, hover, typing, phase, trick: conv.trick, gabarito: gab.status, listening, anger, topic: topicOf(turn?.answer?.citations) });
  const said = speech(t, {
    phase,
    poke: poke.mood,
    happyCount: poke.happyCount,
    hover,
    typing,
    trick: conv.trick,
    question: turn?.question,
    anger,
    gabarito: gab.status ? { status: gab.status, done: gab.done, total: gab.total, misses: gab.misses, paused: gab.paused } : null,
    listening,
    limited: turn?.limited,
  });
  // procurando, ela olha para a mesa; digitando ou ouvindo, para o campo lá embaixo à direita
  const answer = turn?.status === "done" ? turn.answer : undefined;
  const readerOn = reader !== null && !embed?.open && !gab.open;
  const covered = Boolean(embed?.open) || gab.open || historyOpen || readerOn;
  const scene = useMemo(() => sceneOf({ phase, answer, gabarito: gab.status, poke: poke.mood, covered }), [phase, answer, gab.status, poke.mood, covered]);
  // durante a cena, ela olha para o que está fazendo
  const gaze = phase === "searching" && !poke.mood ? { x: 0.3, y: 0.4 } : (typing || listening) && !poke.mood ? { x: 0.75, y: 0.7 } : scene && sceneGaze ? sceneGaze : followed;
  // no pé da mesa ficam as últimas; passando disso, "Ver todas" abre a lista inteira por cima da mesa
  const earlier = conv.turns.filter((other) => other.status === "done" && other.id !== turn?.id);
  const pile = earlier.slice(-6);
  const { send: sendQuestion, select } = conv;
  const send = useCallback(
    (question: string) => {
      setHistoryOpen(false);
      setReader(null);
      return sendQuestion(question);
    },
    [sendQuestion],
  );
  const pick = useCallback(
    (id: string) => {
      setHistoryOpen(false);
      select(id);
    },
    [select],
  );
  const closeHistory = useCallback(() => setHistoryOpen(false), []);
  // o placar e o "Colocar no seu site" abrem no mesmo lugar: o documento em leitura sai
  const otherPanel = gab.open || Boolean(embed?.open);
  useEffect(() => {
    if (otherPanel) setReader(null);
  }, [otherPanel]);

  // a resposta sendo lida saiu da mesa (foi para a pilha): sem o botão dela à vista, a leitura para
  const { speakingId, stop: stopSpeaking } = speaker;
  const onDesk = turn?.id;
  useEffect(() => {
    if (speakingId && speakingId !== onDesk) stopSpeaking();
  }, [onDesk, speakingId, stopSpeaking]);

  // o botão aparece em dois lugares, um de cada vez (styles.css): no pé da coluna da Lina e, em janela baixa, no cabeçalho
  const trickToggle = (
    <button type="button" className={`trick-toggle${conv.trick ? " trick-toggle--on" : ""}`} aria-pressed={conv.trick} onClick={() => conv.restart(conv.trick ? "normal" : "trick")}>
      <ShieldIcon />
      {conv.trick ? t.trickOff : t.trickOn}
    </button>
  );

  return (
    <div className="desk-page">
      <header className="desk-page__header">
        <div className="desk-page__brand">
          <span className="brand">{t.appName}</span>
          {conv.trick ? <Score lina={conv.score} /> : <span className="desk-page__subtitle">{t.deskSubtitle}</span>}
        </div>
        <div className="desk-page__actions">
          {/* em janela baixa as perguntas de exemplo sobem para cá, e a linha acima do campo some (styles.css) */}
          <Pills className="desk-page__try" examples={conv.trick ? t.tricks : t.examples} active={turn?.question} busy={conv.pending} onPick={send} />
          {trickToggle}
        </div>
      </header>

      <main className="desk-page__main">
        <section ref={columnRef} className="lina-col" aria-label={t.linaLabels.idle}>
          <div className="lina-col__say">
            <div role="status" aria-live="polite" className={`bubble bubble--${said.tone}`} key={said.text}>
              {said.text}
            </div>
          </div>
          {phase === "error" && turn && (
            <button type="button" className="retry" onClick={() => conv.retry(turn.id)}>
              {t.retry}
            </button>
          )}
          <div ref={linaRef}>
            <Lina
              ref={linaHandle}
              mesh={LINA_MESH}
              size={linaSize}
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
          <GabaritoCard gab={gab} />
          {trickToggle}
        </section>

        <div className="desk-col">
          <section className="desk" aria-label={t.desk}>
            <div ref={deskRef} className="desk__scroll">
              {(phase === "idle" || phase === "error") && (
                <div className="desk__idle">
                  {documents.data && <Folders documents={documents.data} motion="fan" onOpen={openFolder} />}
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
                  <ul className="promises">
                    {t.deskPromises.map((promise) => (
                      <li key={promise.title} className="promise">
                        <strong className="promise__title">{promise.title}</strong>
                        <span className="promise__text">{promise.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {phase === "searching" && documents.data && (
                <div className="desk__search">
                  <Folders documents={documents.data} motion="shuffle" />
                </div>
              )}

              {answer && answer.citations.length > 0 && (phase === "answered" || phase === "refused") && (
                <CitedAnswer key={turn?.id} answer={answer} refused={phase === "refused"} onOpen={openCited}>
                  {turn && (
                    <Feedback
                      onDesk
                      value={conv.feedback[turn.id]}
                      handoff={conv.handoffOf(turn.id)}
                      onRate={(v) => conv.rate(turn.id, v)}
                      onHuman={() => conv.handOff(turn.id)}
                    >
                      <ListenButton speaker={speaker} id={turn.id} text={spokenText(answer)} />
                      <CopyButton text={answerAsText(t, answer, lang)} />
                    </Feedback>
                  )}
                </CitedAnswer>
              )}

              {answer && phase === "abstained" && (
                <div className="desk__answer" key={turn?.id}>
                  <Asked question={answer.question} />
                  <EmptyFolder reason={answer.text} note={answer.note} protocol={answer.handoff?.protocol} conflict={Boolean(answer.conflict)} basis={answer.basis} sides={answer.conflict?.sides} />
                  {turn && (
                    <div className="desk__listen">
                      <ListenButton speaker={speaker} id={turn.id} text={spokenText(answer)} />
                      <CopyButton text={answerAsText(t, answer, lang)} />
                      <Trace meta={answer.meta} />
                    </div>
                  )}
                </div>
              )}
            </div>

            {pile.length > 0 && (
              <div className="pile">
                <p className="pile__title">
                  <strong>{t.pileTitle}</strong>
                  <span className="pile__hint"> · {t.pileHint}</span>
                </p>
                <div className="pile__sheets">
                  {pile.map((old, i) => {
                    const kind = old.answer?.kind ?? "abstained";
                    const sheets = old.answer?.citations.length ?? 0;
                    return (
                      <button
                        key={old.id}
                        type="button"
                        className={`pile__sheet pile__sheet--${kind}`}
                        style={{ zIndex: i + 1, transform: `rotate(${[-4, 3, -2, 4, -3, 2][i % 6]}deg)` }}
                        aria-label={t.bringBack(old.question)}
                        onClick={() => conv.select(old.id)}
                      >
                        <span className="pile__tag">
                          {t.pileTag[kind]}
                          {sheets > 1 && ` · ${t.sheetsCount(sheets)}`}
                        </span>
                        <span className="pile__question">{old.question}</span>
                      </button>
                    );
                  })}
                </div>
                {earlier.length > 3 && (
                  <button type="button" className={`pile__all${earlier.length > pile.length ? " pile__all--more" : ""}`} onClick={() => setHistoryOpen(true)}>
                    {t.pileAll(earlier.length)}
                  </button>
                )}
              </div>
            )}

            {embed?.open ? (
              // por cima da página inteira, e não dentro da mesa: a prévia do widget precisa de altura para caber
              createPortal(
                <div
                  className="page-overlay"
                  onPointerDown={(event) => {
                    if (event.target === event.currentTarget) embed.close();
                  }}
                >
                  <EmbedPanel onClose={embed.close} />
                </div>,
                document.body,
              )
            ) : (
              gab.open ? (
                <div className="desk__overlay">
                  <GabaritoPanel gab={gab} />
                </div>
              ) : reader && documents.data ? (
                <div className="desk__overlay">
                  <DocumentPanel target={reader} documents={documents.data} onPick={setReader} onClose={closeReader} />
                </div>
              ) : (
                historyOpen && (
                  <div className="desk__overlay">
                    <HistoryPanel turns={earlier} onPick={pick} onClose={closeHistory} />
                  </div>
                )
              )
            )}
          </section>
          <div className="try">
            <span className="try__label">{t.tryLabel}</span>
            <Pills examples={conv.trick ? t.tricks : t.examples} active={turn?.question} busy={conv.pending} onPick={send} />
          </div>
          <AskForm id="ask-desk" onSend={send} busy={conv.pending} onTyping={setTyping} onListening={setListening} onListenStart={speaker.stop} hush={hush} />
        </div>
        <LinaScene scene={scene} sceneKey={`${scene?.kind}:${turn?.id ?? ""}`} lina={linaHandle} onGaze={setSceneGaze} />
      </main>
      <Footer onEmbed={embed?.show} />
    </div>
  );
}

/** A pergunta que está na mesa, no alto da resposta: quem olha a tela (ou uma captura dela) vê a que a resposta responde. */
function Asked({ question }: { question: string }) {
  const { t } = useI18n();
  return (
    <p className="asked">
      <span className="asked__label">{t.asked}</span> <q className="asked__question">{question}</q>
    </p>
  );
}

/**
 * Uma resposta com fonte na mesa: as folhas empilhadas à esquerda e, à direita, a resposta em português simples, a
 * conta, a linha do tempo, as fontes por escrito e o rastro. A lista de fontes e a pilha abrem a mesma folha.
 */
function CitedAnswer({ answer, refused, onOpen, children }: { answer: Answer; refused: boolean; onOpen: (citation: Citation) => void; children?: ReactNode }) {
  const { t } = useI18n();
  const [front, setFront] = useState(0);
  return (
    <div className="desk__answer">
      <Asked question={answer.question} />
      <SheetStack citations={answer.citations} refused={refused} front={front} onFront={setFront} onOpen={onOpen} />
      <div className="plain">
        <span className="plain__label">{t.plain}</span>
        <p className={`plain__text${answer.text.length > 110 ? " plain__text--long" : ""}`}>{answer.text}</p>
        {answer.calculation && <Calc calculation={answer.calculation} />}
        {answer.note && <p className="plain__note">{answer.note}</p>}
        {answer.timeline && <Timeline steps={answer.timeline} />}
        <Sources citations={answer.citations} front={front} onShow={setFront} />
        {children}
        <Trace meta={answer.meta} />
      </div>
    </div>
  );
}
