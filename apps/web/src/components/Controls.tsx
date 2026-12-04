import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { LIMITS } from "@app/contract";
import type { FeedbackValue } from "@app/contract";
import { VOICE_MODE } from "../api";
import { useVoiceInput } from "../hooks/useVoice";
import type { Speaker } from "../hooks/useVoice";
import { useI18n } from "../i18n";
import type { Example } from "../i18n/pt";
import { humanButton } from "../lib/support";
import type { HandoffState } from "../lib/support";

/**
 * O campo "Pergunte à Lina", com o microfone. Manda a pergunta e limpa o campo só se a Lina aceitou (não estava
 * procurando). A pergunta falada vai para o campo e é enviada do mesmo jeito.
 */
export function AskForm({
  onSend,
  busy,
  onTyping,
  onListening,
  onListenStart,
  hush = 0,
  id,
}: {
  onSend: (q: string) => boolean;
  busy: boolean;
  onTyping: (on: boolean) => void;
  /** Microfone aberto ou transcrevendo: a Lina fica ouvindo. */
  onListening?: (on: boolean) => void;
  /** Logo antes de o microfone abrir: a leitura em voz alta para, para o microfone não ouvir a própria Lina. */
  onListenStart?: () => void;
  /** Muda quando o microfone precisa parar sem enviar nada (o chat do widget fechou). */
  hush?: number;
  id: string;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const voice = useVoiceInput((heard) => {
    const question = heard.slice(0, LIMITS.question);
    setDraft(question);
    if (onSend(question)) setDraft("");
  });
  const { cancel: cancelVoice, state: voiceState } = voice;

  useEffect(() => {
    onListening?.(voiceState !== "idle");
  }, [voiceState, onListening]);

  useEffect(() => {
    if (hush) cancelVoice();
  }, [hush, cancelVoice]);

  function toggleMic() {
    if (voiceState === "idle") onListenStart?.();
    voice.toggle();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (onSend(draft)) setDraft("");
  }

  return (
    <div className="ask-box">
      {voice.problem && (
        <p className="ask-box__problem" role="alert">
          {voice.problem === "denied" ? t.voiceDenied : t.voiceFailed}
        </p>
      )}
      {/* com a voz pela API, a gravação sai da máquina: o aviso aparece enquanto o microfone está ligado */}
      {VOICE_MODE === "api" && voiceState !== "idle" && !voice.problem && (
        <p className="ask-box__note" role="status">
          {t.micService}
        </p>
      )}
      <form className="ask" onSubmit={submit}>
        <label className="visually-hidden" htmlFor={id}>
          {t.askLabel}
        </label>
        <input
          id={id}
          className="ask__input"
          placeholder={t.askPlaceholder}
          autoComplete="off"
          maxLength={LIMITS.question}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            voice.clearProblem();
          }}
          onFocus={() => onTyping(true)}
          onBlur={() => onTyping(false)}
        />
        {voice.available && (
          <button
            type="button"
            className={`ask__mic${voiceState === "idle" ? "" : " ask__mic--on"}`}
            aria-label={voiceState === "transcribing" ? t.micSending : voiceState === "listening" ? t.micStop : t.micStart}
            title={VOICE_MODE === "api" ? t.micService : undefined}
            aria-busy={voiceState === "transcribing" || undefined}
            disabled={voiceState === "transcribing" || (busy && voiceState === "idle")}
            onClick={toggleMic}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </button>
        )}
        <button className="ask__send" type="submit" aria-label={t.send} disabled={busy || !draft.trim()}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      </form>
    </div>
  );
}

/** O "Ouvir" de uma resposta: lê o texto em voz alta; tocar de novo para. Some quando não há voz. */
export function ListenButton({ speaker, id, text }: { speaker: Speaker; id: string; text: string }) {
  const { t } = useI18n();
  if (!speaker.available) return null;
  const on = speaker.speakingId === id;
  return (
    <button type="button" className={`listen${on ? " listen--on" : ""}`} onClick={() => speaker.toggle(id, text)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {on ? <rect x="7" y="7" width="10" height="10" rx="1.5" /> : <path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}
      </svg>
      {on ? t.listenStop : t.listen}
    </button>
  );
}

/**
 * "Copiar com a fonte": põe na área de transferência a pergunta, a resposta e cada trecho citado, em texto puro.
 * Onde o navegador não dá a área de transferência (página sem HTTPS, moldura sem permissão), copia por uma seleção.
 */
export function CopyButton({ text }: { text: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState(copyBySelection(text) ? "copied" : "failed");
    }
  };
  return (
    <button type="button" className={`listen copy${state === "copied" ? " listen--on" : ""}`} onClick={copy}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {state === "copied" ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : <path d="M9 9h10v11H9zM5 15V4h10" />}
      </svg>
      <span role="status" aria-live="polite">
        {state === "copied" ? t.copied : state === "failed" ? t.copyFailed : t.copy}
      </span>
    </button>
  );
}

function copyBySelection(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

/** As perguntas de exemplo em pílulas. As tentativas de enganar ficam tracejadas. */
export function Pills({ examples, active, busy, onPick, className = "" }: { examples: Example[]; active?: string; busy: boolean; onPick: (q: string) => void; className?: string }) {
  return (
    <div className={`pills ${className}`}>
      {examples.map((ex) => (
        <button
          key={ex.label}
          type="button"
          className={`pill${ex.tricky ? " pill--tricky" : ""}${active === ex.question ? " pill--active" : ""}`}
          disabled={busy}
          onClick={() => onPick(ex.question)}
        >
          {ex.label}
        </button>
      ))}
    </div>
  );
}

/** O placar do modo "Tente me enganar". Ninguém nunca ganhou da Lina, então o "você" fica no zero. */
export function Score({ lina, small = false }: { lina: number; small?: boolean }) {
  const { t } = useI18n();
  return (
    <span className={`score${small ? " score--small" : ""}`}>
      {t.scoreLina} <strong>{lina}</strong> × <strong>0</strong> {t.scoreYou}
    </span>
  );
}

export function ShieldIcon() {
  return (
    <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
    </svg>
  );
}

/**
 * Joinha, "não ajudou" e "Falar com uma pessoa". Os três vão para a API: o joinha volta a como estava se ela não
 * registrar, e o atendimento mostra o protocolo que ela devolveu.
 */
export function Feedback({
  value,
  handoff,
  onRate,
  onHuman,
  onDesk = false,
  children,
}: {
  value?: FeedbackValue;
  handoff: HandoffState;
  onRate: (v: FeedbackValue) => void;
  onHuman: () => void;
  onDesk?: boolean;
  /** O que vem antes do joinha (o "Ouvir"). */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const human = humanButton(handoff);
  // Anuncia o que mudou depois que a resposta apareceu: o pedido que a pessoa fez aqui. O "não sei" que já chega
  // encaminhado não é anunciado daqui: o protocolo dele está no cartão do atendimento.
  const [first] = useState(handoff.status);
  const announce =
    handoff.status === first ? "" : handoff.status === "done" ? `${t.humanSent} · ${t.humanSentProtocol(handoff.protocol)}` : handoff.status === "pending" ? t.humanCalling : handoff.status === "error" ? t.humanRetry : "";
  return (
    <div className={`feedback${onDesk ? " feedback--desk" : ""}`}>
      {children}
      {/* os dois joinhas andam juntos: em linha estreita descem os dois, nunca um só */}
      <span className="feedback__votes">
        <button type="button" className={`feedback__icon${value === "up" ? " feedback__icon--up" : ""}`} aria-label={t.useful} aria-pressed={value === "up"} onClick={() => onRate("up")}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M7 10v11H3V10zM7 10l4-8a3 3 0 0 1 3 3v4h6a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.6 21H7" />
          </svg>
        </button>
        <button type="button" className={`feedback__icon${value === "down" ? " feedback__icon--down" : ""}`} aria-label={t.notUseful} aria-pressed={value === "down"} onClick={() => onRate("down")}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17 14V3h4v11zM17 14l-4 8a3 3 0 0 1-3-3v-4H4a2 2 0 0 1-2-2.3l1.4-8A2 2 0 0 1 5.4 3H17" />
          </svg>
        </button>
      </span>
      {/* aria-disabled, e não disabled: o botão continua no Tab e não derruba o foco; o toque é ignorado em handOff */}
      <button
        type="button"
        className={`feedback__human feedback__human--${human.label}`}
        aria-disabled={human.disabled || undefined}
        aria-busy={handoff.status === "pending" || undefined}
        onClick={human.disabled ? undefined : onHuman}
      >
        {handoff.status === "done" ? (
          <>
            {t.humanSent} · <span className="feedback__protocol">{t.humanSentProtocol(handoff.protocol)}</span>
          </>
        ) : human.label === "calling" ? (
          t.humanCalling
        ) : human.label === "retry" ? (
          t.humanRetry
        ) : (
          t.human
        )}
      </button>
      <span className="visually-hidden" role="status" aria-live="polite">
        {announce}
      </span>
    </div>
  );
}
