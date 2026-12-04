import { useEffect, useRef } from "react";
import type { AnswerKind } from "@app/contract";
import { useI18n } from "../i18n";
import type { Gabarito } from "../hooks/useGabarito";

function RowIcon({ state }: { state: "ok" | "miss" | "waiting" }) {
  if (state === "waiting") return <span className="gabarito__icon gabarito__icon--waiting" aria-hidden="true" />;
  return (
    <svg className={`gabarito__icon gabarito__icon--${state}`} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      {state === "ok" ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : <path d="M6 6l12 12M18 6L6 18" />}
    </svg>
  );
}

/** Os números do placar: acertos por tipo e regras inventadas (a meta é zero). */
export function GabaritoScoreRows({ gab, compact = false }: { gab: Gabarito; compact?: boolean }) {
  const { t } = useI18n();
  const { score } = gab;
  const rows: [string, string][] = [
    [t.gabaritoRows.answered, `${score.answered.ok}/${score.answered.total}`],
    [t.gabaritoRows.abstained, `${score.abstained.ok}/${score.abstained.total}`],
    [t.gabaritoRows.refused, `${score.refused.ok}/${score.refused.total}`],
  ];
  return (
    <dl className={`score-rows${compact ? " score-rows--compact" : ""}`}>
      {rows.map(([label, value]) => (
        <div key={label} className="score-rows__row">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
      <div className={`score-rows__row score-rows__row--${score.invented ? "bad" : "good"}`}>
        <dt>{t.gabaritoRows.invented}</dt>
        <dd>{score.invented}</dd>
      </div>
    </dl>
  );
}

/**
 * O cartão do placar, embaixo da Lina na mesa: os números da última rodada e o botão para rodar ou abrir. Antes da
 * primeira rodada não há número para mostrar: fica só um botão discreto que diz o que ele faz.
 */
export function GabaritoCard({ gab }: { gab: Gabarito }) {
  const { t } = useI18n();
  if (gab.done === 0 && !gab.running) {
    return (
      <button type="button" className="gabarito-teaser" onClick={gab.start}>
        {t.gabaritoTeaser(gab.total)}
      </button>
    );
  }
  return (
    <section className="gabarito-card" aria-label={t.gabaritoTitle}>
      <span className="gabarito-card__title">{t.gabaritoTitle}</span>
      <GabaritoScoreRows gab={gab} compact />
      <button type="button" className="gabarito-card__button" onClick={gab.done && !gab.open ? gab.show : gab.start} disabled={gab.running}>
        {gab.running ? t.gabaritoProgress(gab.done, gab.total) : gab.done && !gab.open ? t.gabaritoOpen : gab.done ? t.gabaritoRunAgain : t.gabaritoRun}
      </button>
    </section>
  );
}

const kindLabel = (t: ReturnType<typeof useI18n>["t"], kind: AnswerKind | "error") =>
  kind === "error" ? t.gabaritoKind.error : t.gabaritoKind[kind];

/**
 * O PAINEL DO PLACAR: os números subindo enquanto o gabarito roda e a lista das 32 perguntas, com o que se esperava
 * e o que veio. As que erraram ficam em vermelho. Esc fecha.
 */
export function GabaritoPanel({ gab }: { gab: Gabarito }) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const { close } = gab;

  // abre com o foco no título; ao fechar, o foco volta para onde estava (o link ou o botão que abriu)
  useEffect(() => {
    const before = document.activeElement;
    heading.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <section className="gabarito" aria-labelledby="gabarito-title">
      <header className="gabarito__head">
        <h2 id="gabarito-title" className="gabarito__title" tabIndex={-1} ref={heading}>
          {t.gabaritoTitle}
        </h2>
        <button type="button" className="gabarito__close" aria-label={t.gabaritoClose} onClick={close}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <p className="gabarito__intro">{t.gabaritoIntro}</p>

      <GabaritoScoreRows gab={gab} />

      <div className="gabarito__progress">
        <div className="gabarito__bar" role="progressbar" aria-valuemin={0} aria-valuemax={gab.total} aria-valuenow={gab.done} aria-label={t.gabaritoProgress(gab.done, gab.total)}>
          <span style={{ width: `${(gab.done / gab.total) * 100}%` }} />
        </div>
        <span className="gabarito__count" role="status">
          {t.gabaritoProgress(gab.done, gab.total)}
        </span>
        {gab.running ? (
          <button type="button" className="gabarito__action" onClick={gab.stop}>
            {t.gabaritoStop}
          </button>
        ) : (
          <button type="button" className="gabarito__action gabarito__action--main" onClick={gab.start}>
            {gab.done ? t.gabaritoRunAgain : t.gabaritoRun}
          </button>
        )}
      </div>

      <ol className="gabarito__list">
        {gab.rows.map((row) => {
          const state = !row.result ? "waiting" : row.result.ok ? "ok" : "miss";
          const got = row.failed ? "error" : row.result?.got;
          return (
            <li key={row.gcase.id} className={`gabarito__row gabarito__row--${state}`}>
              <RowIcon state={state} />
              <span className="visually-hidden">{state === "ok" ? t.gabaritoOk : state === "miss" ? t.gabaritoMiss : t.gabaritoWaiting}</span>
              <span className="gabarito__question">{row.gcase.question}</span>
              <span className="gabarito__kinds">
                {t.gabaritoExpected}: {kindLabel(t, row.gcase.expect.kind)}
                {got && (
                  <>
                    {" · "}
                    {t.gabaritoGot}: {kindLabel(t, got)}
                  </>
                )}
                {row.result?.invented && <strong className="gabarito__invented"> · {t.gabaritoInvented}</strong>}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
