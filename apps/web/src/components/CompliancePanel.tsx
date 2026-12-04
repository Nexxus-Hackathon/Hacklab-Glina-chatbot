import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import type { DocumentSummary } from "@app/contract";
import { api } from "../api";
import { useI18n } from "../i18n";
import type { Texts } from "../i18n/pt";
import { formatDateTime } from "../lib/format";
import { complianceQueue, itemName, labelOf, share } from "../lib/insights";
import type { QueueEntry } from "../lib/insights";

// O painel reaproveita as classes do placar (styles.css); o estilo próprio é só o que a disposição pede.
const overlay: CSSProperties = { position: "fixed", zIndex: 70 };
const sheet: CSSProperties = { width: "100%", maxWidth: 760, margin: "0 auto" };
const scroll: CSSProperties = { flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: 14, overflowY: "auto" };
const heading: CSSProperties = { margin: "4px 0 0", fontFamily: "var(--font-display)", fontSize: 16 };
const list: CSSProperties = { display: "flex", flexDirection: "column", gap: 4, margin: 0, padding: 0, listStyle: "none" };
const row: CSSProperties = { gridTemplateColumns: "3.2em minmax(0, 1fr)", background: "var(--surface)" };
const count: CSSProperties = { gridRow: "span 2", fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 700, lineHeight: 1.2, fontVariantNumeric: "tabular-nums" };

/** Um item dos documentos pelo nome ("FAQ v1, item 4.3"); o id como veio quando o documento não está na lista. */
function itemText(t: Texts, ref: string, documents: readonly DocumentSummary[]): string {
  const name = itemName(ref, documents);
  return name ? t.complianceItem(name.title, name.version, name.section) : ref;
}

/** Uma linha da fila: quantas vezes, o assunto e de onde ele vem. */
function QueueRow({ entry, documents }: { entry: QueueEntry; documents: readonly DocumentSummary[] }) {
  const { t } = useI18n();
  // lacuna e divergência: o assunto, e de onde ele vem; fora dos documentos: o item que a busca achou mais perto
  const [subject, detail] =
    entry.kind === "gap"
      ? [labelOf(t.complianceGapTopics, entry.key), entry.basis ? `${t.complianceEntry.gap} · ${t.complianceDeclaredBy} ${itemText(t, entry.basis, documents)}` : t.complianceEntry.gap]
      : entry.kind === "divergent"
        ? [labelOf(t.complianceDivergenceTopics, entry.key), t.complianceEntry.divergent]
        : [t.complianceEntry.nearest, `${t.complianceNearest} ${itemText(t, entry.key, documents)}`];
  return (
    <li className="gabarito__row" style={row}>
      <span style={count} aria-hidden="true">
        {entry.count}
      </span>
      <span className="gabarito__question">{subject}</span>
      <span className="gabarito__kinds">
        {detail}
        {/* o número grande da linha já mostra quantas vezes; a frase fica para o leitor de tela */}
        <span className="visually-hidden"> · {t.complianceTimes(entry.count)}</span>
      </span>
    </li>
  );
}

/** Contagens por chave (motivo do "não sei", categoria da recusa), no formato dos números do placar. */
function Counts({ entries, labels }: { entries: { key: string; count: number }[]; labels: Readonly<Record<string, string>> }) {
  return (
    <dl className="score-rows">
      {entries.map((entry) => (
        <div key={entry.key} className="score-rows__row">
          <dt>{labelOf(labels, entry.key)}</dt>
          <dd>{entry.count}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * O PAINEL DO COMPLIANCE: o que a Lina não soube responder vira fila do que falta nos documentos (lacunas com o item
 * que declara a falta, divergências e o item mais próximo do que ficou fora), mais as tentativas de manipulação
 * recusadas. Só contagens de GET /insights: nenhuma pergunta, nenhum IP. Lê a rota ao abrir, sem ficar consultando
 * (ela tem limite por IP). Esc ou um clique fora fecha.
 */
export function CompliancePanel({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n();
  const title = useRef<HTMLHeadingElement>(null);
  const insights = useQuery({ queryKey: ["insights"], queryFn: api.getInsights, staleTime: 0, refetchOnWindowFocus: false, retry: false });
  const documents = useQuery({ queryKey: ["documents"], queryFn: api.getDocuments });
  const docs = documents.data ?? [];

  // abre com o foco no título; ao fechar, o foco volta para onde estava (o link ou o item do menu que abriu)
  useEffect(() => {
    const before = document.activeElement;
    title.current?.focus();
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

  const data = insights.data;
  const queue = data ? complianceQueue(data) : [];
  const kinds = data
    ? ([
        [t.complianceKinds.total, data.total, null],
        [t.complianceKinds.answered, data.byKind.answered, share(data.byKind.answered, data.total)],
        [t.complianceKinds.abstained, data.byKind.abstained, share(data.byKind.abstained, data.total)],
        [t.complianceKinds.refused, data.byKind.refused, share(data.byKind.refused, data.total)],
      ] as const)
    : [];

  return createPortal(
    <div
      className="chat-page__overlay"
      style={overlay}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="gabarito" style={sheet} role="dialog" aria-modal="true" aria-labelledby="compliance-title">
        <header className="gabarito__head">
          <h2 id="compliance-title" className="gabarito__title" tabIndex={-1} ref={title}>
            {t.complianceTitle}
          </h2>
          <button type="button" className="gabarito__close" aria-label={t.complianceClose} onClick={onClose}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>
        <p className="gabarito__intro">{t.complianceIntro}</p>

        {insights.isPending ? (
          <p className="gabarito__count" role="status">
            {t.complianceLoading}
          </p>
        ) : insights.isError || !data ? (
          <div className="gabarito__progress" role="alert">
            <span className="gabarito__count">{t.complianceError}</span>
            <button type="button" className="gabarito__action" onClick={() => void insights.refetch()}>
              {t.complianceRetry}
            </button>
          </div>
        ) : (
          <div style={scroll}>
            <dl className="score-rows">
              {kinds.map(([label, value, percent]) => (
                <div key={label} className="score-rows__row">
                  <dt>{percent === null ? label : `${label} · ${percent}%`}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>

            <h3 style={heading}>{t.complianceQueueTitle}</h3>
            {queue.length ? (
              <ol style={list}>
                {queue.map((entry) => (
                  <QueueRow key={`${entry.kind}:${entry.key}:${entry.kind === "gap" ? (entry.basis ?? "") : ""}`} entry={entry} documents={docs} />
                ))}
              </ol>
            ) : (
              <p className="gabarito__kinds">{t.complianceQueueEmpty}</p>
            )}

            {data.abstainedByReason.length > 0 && (
              <>
                <h3 style={heading}>{t.complianceReasonsTitle}</h3>
                <Counts entries={data.abstainedByReason} labels={t.complianceReasons} />
              </>
            )}

            <h3 style={heading}>{t.complianceAttemptsTitle}</h3>
            {data.attempts.length ? <Counts entries={data.attempts} labels={t.complianceAttempts} /> : <p className="gabarito__kinds">{t.complianceAttemptsEmpty}</p>}

            <p className="gabarito__kinds">{t.complianceSince(data.window, formatDateTime(data.since, lang))}</p>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
