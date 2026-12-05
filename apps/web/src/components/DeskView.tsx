import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import type { Answer, Citation, DocumentSummary } from "@app/contract";
import { useI18n } from "../i18n";
import { kindsOf, phaseOf } from "../hooks/useConversation";
import type { Conversation, Turn } from "../hooks/useConversation";
import type { Gabarito } from "../hooks/useGabarito";
import { useGaze } from "../hooks/useGaze";
import type { Gaze } from "../hooks/useGaze";
import { useLinaPoke } from "../hooks/useLinaPoke";
import type { Speaker } from "../hooks/useVoice";
import { DESK_LINA_MAX, DESK_WIDE_WIDTH, arrived, deskFit, deskLinaSize, pageAt, wheelRest, wheelStep } from "../lib/layout";
import type { Heading } from "../lib/layout";
import { angerLevel, linaLook, topicOf } from "../lib/lina";
import { meshEnabled } from "../lib/rig";
import { sceneOf } from "../lib/scene";
import { answerAsText } from "../lib/source";
import { speech } from "../lib/speech";
import { neighbor, threadsOf } from "../lib/threads";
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
 * acima do campo. A Lina grande fala pelo balão à esquerda. À direita, a mesa mostra as respostas da conversa aberta,
 * uma embaixo da outra, cada uma do tamanho da mesa e com as folhas de cada trecho empilhadas: rolar passa de uma
 * para a outra, e os pontos na borda direita dizem em qual a mesa está. As conversas da visita ficam na barra à
 * direita. O placar do gabarito e o "Colocar no seu site" abrem por cima da mesa. A página tem a altura da janela e
 * não rola, e em janela baixa a Lina encolhe. Em cada resposta a Lina faz uma cena na mesa (LinaScene).
 */
export function DeskView({
  conv,
  documents,
  gab,
  speaker,
  embed,
  hush,
  onTour,
}: {
  conv: Conversation;
  documents: UseQueryResult<DocumentSummary[]>;
  gab: Gabarito;
  speaker: Speaker;
  embed: EmbedPage | null;
  /** Muda quando o microfone precisa parar sem enviar nada. */
  hush: number;
  /** O "Refazer o tour" do rodapé. */
  onTour: () => void;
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
    setLinaSize(deskLinaSize(column.clientHeight - (content - frame.offsetHeight)));
  }, []);
  useLayoutEffect(fitLina);
  useEffect(() => {
    window.addEventListener("resize", fitLina);
    return () => window.removeEventListener("resize", fitLina);
  }, [fitLina]);
  // a parte da mesa que rola: as respostas da conversa aberta, uma embaixo da outra
  const deskRef = useRef<HTMLDivElement>(null);
  // enquanto a mesa rola, a cena da Lina espera
  const [moving, setMoving] = useState(false);
  // a barra das conversas começa aberta só em janela larga, onde ela fica ao lado da mesa
  const [historyOpen, setHistoryOpen] = useState(() => window.innerWidth >= DESK_WIDE_WIDTH);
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
  const covered = Boolean(embed?.open) || gab.open || readerOn;
  const scene = useMemo(() => sceneOf({ phase, answer, gabarito: gab.status, poke: poke.mood, covered: covered || moving }), [phase, answer, gab.status, poke.mood, covered, moving]);
  // durante a cena, ela olha para o que está fazendo
  const gaze = phase === "searching" && !poke.mood ? { x: 0.3, y: 0.4 } : (typing || listening) && !poke.mood ? { x: 0.75, y: 0.7 } : scene && sceneGaze ? sceneGaze : followed;
  // a barra à direita lista as conversas; a mesa mostra as perguntas da conversa aberta
  const threads = useMemo(() => threadsOf(conv.turns, conv.thread), [conv.turns, conv.thread]);
  const pages = useMemo(() => conv.turns.filter((other) => other.thread === conv.thread), [conv.turns, conv.thread]);
  const onDeskId = turn?.id;
  const { send: sendQuestion, select, newThread } = conv;
  const send = useCallback(
    (question: string) => {
      setReader(null);
      return sendQuestion(question);
    },
    [sendQuestion],
  );
  // em janela estreita a barra fica por cima da mesa: escolhida a pergunta, ela fecha para a resposta aparecer
  const pick = useCallback(
    (id: string) => {
      if (window.innerWidth < DESK_WIDE_WIDTH) setHistoryOpen(false);
      select(id);
    },
    [select],
  );
  const startThread = useCallback(() => {
    if (window.innerWidth < DESK_WIDE_WIDTH) setHistoryOpen(false);
    setReader(null);
    newThread();
  }, [newThread]);

  // A mesa parou de rolar: a resposta que cobre o meio dela passa a ser a da mesa. Indo sozinha até uma resposta
  // (`heading`), a mesa só conta como parada quando chega nela.
  const settle = useRef(0);
  const heading = useRef<Heading | null>(null);
  const onDeskScroll = useCallback(() => {
    setMoving(true);
    window.clearTimeout(settle.current);
    const stopped = () => {
      const desk = deskRef.current;
      if (!desk) return;
      const sheets = [...desk.querySelectorAll<HTMLElement>(".desk__page")];
      const id = sheets[pageAt(sheets.map((sheet) => sheet.getBoundingClientRect()), desk.getBoundingClientRect())]?.dataset.turn;
      if (!arrived(id, heading.current, performance.now())) {
        settle.current = window.setTimeout(stopped, 140);
        return;
      }
      heading.current = null;
      setMoving(false);
      if (id && id !== onDeskId) select(id);
    };
    settle.current = window.setTimeout(stopped, 140);
  }, [onDeskId, select]);
  useEffect(() => () => window.clearTimeout(settle.current), []);

  // Resposta escolhida por fora da rolagem (pontos da borda, barra das conversas, pergunta nova): a mesa vai até ela.
  // Conversa que acabou de abrir já chega no lugar, sem o caminho.
  const shownThread = useRef<string | null>(null);
  useLayoutEffect(() => {
    const desk = deskRef.current;
    const sheet = onDeskId ? desk?.querySelector<HTMLElement>(`.desk__page[data-turn="${onDeskId}"]`) : null;
    if (!desk || !sheet) {
      shownThread.current = null;
      return;
    }
    const box = desk.getBoundingClientRect();
    const rect = sheet.getBoundingClientRect();
    const opened = shownThread.current !== conv.thread;
    shownThread.current = conv.thread;
    if (!opened && pageAt([rect], box) === 0) return;
    if (Math.abs(rect.top - box.top) < 1) return;
    const smooth = !opened && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    heading.current = smooth ? { id: sheet.dataset.turn ?? "", until: performance.now() + 1500 } : null;
    desk.scrollTo({ top: desk.scrollTop + rect.top - box.top, behavior: smooth ? "smooth" : "auto" });
  }, [onDeskId, conv.thread]);

  // Um giro da roda passa uma resposta inteira. Depois de passar, a roda descansa um instante, e o embalo do trackpad
  // que continua chegando estica o descanso: um gesto não leva duas de uma vez.
  const wheelUntil = useRef(0);
  useEffect(() => {
    const desk = deskRef.current;
    if (!desk) return;
    const onWheel = (event: WheelEvent) => {
      const sheet = desk.querySelector<HTMLElement>(".desk__page--on");
      if (event.ctrlKey || !sheet) return;
      // a roda de alguns navegadores conta em linhas ou em páginas, não em px
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? desk.clientHeight : 1;
      const step = wheelStep({ x: event.deltaX * unit, y: event.deltaY * unit }, sheet.getBoundingClientRect(), desk.getBoundingClientRect());
      if (step === null) return;
      event.preventDefault();
      if (step === 0) return;
      const now = performance.now();
      if (now < wheelUntil.current) {
        wheelUntil.current = wheelRest(wheelUntil.current, now, false);
        return;
      }
      const to = neighbor(pages, onDeskId, step);
      if (!to) return;
      wheelUntil.current = wheelRest(wheelUntil.current, now, true);
      select(to.id);
    };
    desk.addEventListener("wheel", onWheel, { passive: false });
    return () => desk.removeEventListener("wheel", onWheel);
  }, [pages, onDeskId, select]);

  // ↑ ↓ e PageUp/PageDown também passam de resposta, fora dos campos, da barra e do que abre por cima da mesa
  useEffect(() => {
    if (pages.length < 2 || covered) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable], .side")) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const step = event.key === "ArrowUp" || event.key === "PageUp" ? -1 : event.key === "ArrowDown" || event.key === "PageDown" ? 1 : 0;
      const to = step ? neighbor(pages, onDeskId, step) : undefined;
      if (!to) return;
      event.preventDefault();
      select(to.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pages, covered, onDeskId, select]);
  const toggleHistory = useCallback(() => setHistoryOpen((open) => !open), []);
  // o placar e o "Colocar no seu site" abrem no mesmo lugar: o documento em leitura sai
  const otherPanel = gab.open || Boolean(embed?.open);
  useEffect(() => {
    if (otherPanel) setReader(null);
  }, [otherPanel]);

  // a resposta sendo lida saiu da mesa (a mesa rolou para outra, ou a conversa mudou): a leitura para
  const { speakingId, stop: stopSpeaking } = speaker;
  useEffect(() => {
    if (speakingId && speakingId !== onDeskId) stopSpeaking();
  }, [onDeskId, speakingId, stopSpeaking]);

  // o botão aparece em dois lugares, um de cada vez (styles.css): no pé da coluna da Lina e, em janela baixa, no cabeçalho
  const trickToggle = (
    <button type="button" className={`trick-toggle${conv.trick ? " trick-toggle--on" : ""}`} aria-pressed={conv.trick} onClick={() => conv.setMode(conv.trick ? "normal" : "trick")}>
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
          <div ref={linaRef} className="lina-col__figure">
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
            <div ref={deskRef} className={`desk__scroll${pages.length > 1 ? " desk__scroll--many" : ""}`} onScroll={onDeskScroll}>
              {pages.length === 0 ? (
                <DeskPage key="idle" on>
                  <TurnOnDesk turn={undefined} conv={conv} documents={documents} speaker={speaker} onOpen={openCited} onFolder={openFolder} />
                </DeskPage>
              ) : (
                pages.map((item) => (
                  <DeskPage key={item.id} id={item.id} on={item.id === onDeskId} stamp={`${item.status}:${lang}:${pages.length > 1}`}>
                    <TurnOnDesk turn={item} conv={conv} documents={documents} speaker={speaker} onOpen={openCited} onFolder={openFolder} />
                  </DeskPage>
                ))
              )}
            </div>
            {pages.length > 1 && !covered && <Rail turns={pages} current={onDeskId} onPick={select} />}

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
              ) : (
                reader && documents.data && (
                  <div className="desk__overlay">
                    <DocumentPanel target={reader} documents={documents.data} onPick={setReader} onClose={closeReader} />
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
        {/* com um painel por cima da mesa (documento, placar), o botão de menu sairia em cima do "fechar" dele: a barra
            só fica quando está aberta na própria coluna, em janela larga */}
        {(!covered || (historyOpen && window.innerWidth >= DESK_WIDE_WIDTH)) && <HistoryPanel threads={threads} current={conv.thread} onDesk={onDeskId} open={historyOpen} onToggle={toggleHistory} onPick={pick} onNew={startThread} />}
        <LinaScene scene={scene} sceneKey={`${scene?.kind}:${turn?.id ?? ""}`} lina={linaHandle} onGaze={setSceneGaze} />
      </main>
      <Footer onEmbed={embed?.show} onClear={conv.turns.length ? conv.clear : undefined} onTour={onTour} />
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
function CitedAnswer({ answer, refused, still, onOpen, children }: { answer: Answer; refused: boolean; still: boolean; onOpen: (citation: Citation) => void; children?: ReactNode }) {
  const { t } = useI18n();
  const [front, setFront] = useState(0);
  return (
    <div className={`desk__answer${still ? " desk__answer--still" : ""}`}>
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

/**
 * O que a mesa mostra para uma pergunta: as pastas da base enquanto não há resposta, elas embaralhando durante a
 * busca, a resposta com as folhas, ou a pasta vazia do "não sei". A entrada das folhas só toca na resposta que chegou
 * com a pergunta à vista: conversa reaberta mostra tudo pronto.
 */
function TurnOnDesk({
  turn,
  conv,
  documents,
  speaker,
  onOpen,
  onFolder,
}: {
  turn: Turn | undefined;
  conv: Conversation;
  documents: UseQueryResult<DocumentSummary[]>;
  speaker: Speaker;
  onOpen: (citation: Citation) => void;
  onFolder: (id: string) => void;
}) {
  const { t, lang } = useI18n();
  const phase = phaseOf(turn);
  const answer = turn?.status === "done" ? turn.answer : undefined;
  const [searched, setSearched] = useState(turn?.status === "pending");
  if (turn?.status === "pending" && !searched) setSearched(true);
  return (
    <>
      {(phase === "idle" || phase === "error") && (
        <div className="desk__idle">
          {documents.data && <Folders documents={documents.data} motion="fan" onOpen={onFolder} />}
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

      {turn && answer && answer.citations.length > 0 && (phase === "answered" || phase === "refused") && (
        <CitedAnswer answer={answer} refused={phase === "refused"} still={!searched} onOpen={onOpen}>
          <Feedback onDesk value={conv.feedback[turn.id]} handoff={conv.handoffOf(turn.id)} onRate={(v) => conv.rate(turn.id, v)} onHuman={() => conv.handOff(turn.id)}>
            <ListenButton speaker={speaker} id={turn.id} text={spokenText(answer)} />
            <CopyButton text={answerAsText(t, answer, lang)} />
          </Feedback>
        </CitedAnswer>
      )}

      {turn && answer && phase === "abstained" && (
        <div className={`desk__answer${searched ? "" : " desk__answer--still"}`}>
          <Asked question={answer.question} />
          <EmptyFolder reason={answer.text} note={answer.note} protocol={answer.handoff?.protocol} conflict={Boolean(answer.conflict)} basis={answer.basis} sides={answer.conflict?.sides} />
          <div className="desk__listen">
            <ListenButton speaker={speaker} id={turn.id} text={spokenText(answer)} />
            <CopyButton text={answerAsText(t, answer, lang)} />
            <Trace meta={answer.meta} />
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Uma resposta na mesa. Ocupa a altura da mesa e encolhe até caber nela sem rolar: procura a maior escala em que
 * cabe, medindo a cada tentativa. A que está à vista se ajusta a cada desenho; as outras, quando entram, quando o
 * que muda a largura ou o texto delas muda (`stamp`: a resposta chegou, o idioma trocou, os pontos da borda tomaram
 * lugar) e quando a mesa muda de tamanho.
 */
function DeskPage({ id, on, stamp = "", children }: { id?: string; on: boolean; stamp?: string; children: ReactNode }) {
  const page = useRef<HTMLElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const fit = useCallback(() => {
    const sheet = page.current;
    const content = inner.current;
    const desk = sheet?.parentElement;
    if (!sheet || !content || !desk) return;
    const style = getComputedStyle(sheet);
    const room = desk.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const fits = (scale: number) => {
      content.style.setProperty("--fit", String(scale));
      return content.getBoundingClientRect().height <= room + 0.5;
    };
    content.style.setProperty("--fit", String(deskFit(fits)));
  }, []);
  const fitted = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (on || fitted.current !== stamp) fit();
    fitted.current = stamp;
  });
  useEffect(() => {
    const desk = page.current?.parentElement;
    if (!desk) return;
    const observer = new ResizeObserver(fit);
    observer.observe(desk);
    return () => observer.disconnect();
  }, [fit]);
  return (
    <section ref={page} className={`desk__page${on ? " desk__page--on" : ""}`} data-turn={id}>
      <div ref={inner} className="desk__fit">
        {children}
      </div>
    </section>
  );
}

/** Até este número de perguntas os pontos da borda têm o tamanho cheio; acima, encolhem para caber na mesa. */
const RAIL_ROOMY = 10;

/**
 * Os pontos na borda direita da mesa: um por pergunta da conversa aberta, com a cor do tipo da resposta, e cheio o
 * da resposta que está na mesa. As setas passam para a anterior e para a seguinte.
 */
function Rail({ turns, current, onPick }: { turns: Turn[]; current: string | undefined; onPick: (id: string) => void }) {
  const { t } = useI18n();
  const at = turns.findIndex((turn) => turn.id === current);
  const prev = neighbor(turns, current, -1);
  const next = neighbor(turns, current, 1);
  return (
    <nav className={`rail${turns.length > RAIL_ROOMY ? " rail--dense" : ""}`} aria-label={t.threadNav}>
      <button type="button" className="rail__step" disabled={!prev} aria-label={t.threadPrev} title={t.threadPrev} onClick={() => prev && onPick(prev.id)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 15l7-7 7 7" />
        </svg>
      </button>
      {turns.map((turn, index) => (
        <button
          key={turn.id}
          type="button"
          className={`rail__dot rail__dot--${phaseOf(turn)}${turn.id === current ? " rail__dot--on" : ""}`}
          aria-current={turn.id === current ? "true" : undefined}
          aria-label={`${index + 1}. ${turn.question}`}
          title={turn.question}
          onClick={() => onPick(turn.id)}
        />
      ))}
      <button type="button" className="rail__step" disabled={!next} aria-label={t.threadNext} title={t.threadNext} onClick={() => next && onPick(next.id)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 9l7 7 7-7" />
        </svg>
      </button>
      <span className="rail__count" aria-hidden="true">
        {at + 1}/{turns.length}
      </span>
    </nav>
  );
}
