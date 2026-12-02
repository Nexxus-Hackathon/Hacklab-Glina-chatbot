import { useState } from "react";
import type { FormEvent } from "react";
import { LIMITS } from "@app/contract";
import { useI18n } from "../i18n";
import type { Example } from "../i18n/pt";

/** O campo "Pergunte à Lina". Manda a pergunta e limpa o campo só se a Lina aceitou (não estava procurando). */
export function AskForm({ onSend, busy, onTyping, id }: { onSend: (q: string) => boolean; busy: boolean; onTyping: (on: boolean) => void; id: string }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    if (onSend(draft)) setDraft("");
  }

  return (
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
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => onTyping(true)}
        onBlur={() => onTyping(false)}
      />
      <button className="ask__send" type="submit" aria-label={t.send} disabled={busy || !draft.trim()}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 19V5M5 12l7-7 7 7" />
        </svg>
      </button>
    </form>
  );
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

/** Joinha, "não ajudou" e "Falar com uma pessoa". Nesta versão só mudam na tela: ainda não há registro na API. */
export function Feedback({ value, sent, onRate, onHuman, onDesk = false }: { value?: "up" | "down"; sent: boolean; onRate: (v: "up" | "down") => void; onHuman: () => void; onDesk?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={`feedback${onDesk ? " feedback--desk" : ""}`}>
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
      <button type="button" className="feedback__human" onClick={onHuman}>
        {sent ? t.humanSent : t.human}
      </button>
    </div>
  );
}
