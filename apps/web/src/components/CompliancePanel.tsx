import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import type { DocumentSummary } from "@app/contract";
import { api } from "../api";
import { useI18n } from "../i18n";
import type { Texts } from "../i18n/pt";
import { formatDateTime } from "../lib/format";
import { complianceQueue, itemName, labelOf, share } from "../lib/insights";
import type { QueueEntry } from "../lib/insights";

/** Um item dos documentos pelo nome ("FAQ v1, item 4.3"); o id como veio quando o documento não está na lista. */
function itemText(t: Texts, ref: string, documents: readonly DocumentSummary[]): string {
  const name = itemName(ref, documents);
  return name ? t.complianceItem(name.title, name.version, name.section) : ref;
}

/** Uma linha da fila: quantas vezes, o assunto e de onde ele vem. */
function QueueRow({ entry, documents, max }: { entry: QueueEntry; documents: readonly DocumentSummary[]; max: number }) {
  const { t } = useI18n();
  // lacuna e divergência: o assunto, e de onde ele vem; fora dos documentos: o item que a busca achou mais perto
  const [subject, detail] =
    entry.kind === "gap"
      ? [labelOf(t.complianceGapTopics, entry.key), entry.basis ? `${t.complianceEntry.gap} · ${t.complianceDeclaredBy} ${itemText(t, entry.basis, documents)}` : t.complianceEntry.gap]
      : entry.kind === "divergent"
        ? [labelOf(t.complianceDivergenceTopics, entry.key), t.complianceEntry.divergent]
        : [t.complianceEntry.nearest, `${t.complianceNearest} ${itemText(t, entry.key, documents)}`];
  return (
    <li className={`compliance__item compliance__item--${entry.kind}`}>
      <span className="compliance__count" aria-hidden="true">
        {entry.count}
      </span>
      <span className="compliance__subject">{subject}</span>
      <span className="compliance__detail">
        {detail}
        {/* o número da linha já mostra quantas vezes; a frase fica para o leitor de tela */}
        <span className="visually-hidden"> · {t.complianceTimes(entry.count)}</span>
      </span>
      {/* a barra compara a linha com a mais pedida da fila */}
      <span className="compliance__meter" aria-hidden="true">
        <span style={{ width: `${Math.max(4, (entry.count / max) * 100)}%` }} />
      </span>
    </li>
  );
}

/** Contagens por chave (motivo do "não sei", categoria da recusa): o nome, uma barra e o número. */
function Counts({ entries, labels, tone }: { entries: { key: string; count: number }[]; labels: Readonly<Record<string, string>>; tone: "abstained" | "refused" }) {
  const max = Math.max(1, ...entries.map((entry) => entry.count));
  return (
    <dl className={`compliance__counts compliance__counts--${tone}`}>
      {entries.map((entry) => (
        <div key={entry.key} className="compliance__count-row">
          <dt>{labelOf(labels, entry.key)}</dt>
          <dd>{entry.count}</dd>
          <span className="compliance__meter" aria-hidden="true">
            <span style={{ width: `${Math.max(4, (entry.count / max) * 100)}%` }} />
          </span>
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
  const top = Math.max(1, ...queue.map((entry) => entry.count));
  const kinds = data
    ? ([
        ["answered", t.complianceKinds.answered, data.byKind.answered],
        ["abstained", t.complianceKinds.abstained, data.byKind.abstained],
        ["refused", t.complianceKinds.refused, data.byKind.refused],
      ] as const)
    : [];

  return createPortal(
    <div
      className="page-overlay"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="compliance" role="dialog" aria-modal="true" aria-labelledby="compliance-title">
        <header className="compliance__head">
          <div>
            <h2 id="compliance-title" className="compliance__title" tabIndex={-1} ref={title}>
              {t.complianceTitle}
            </h2>
            <p className="compliance__intro">{t.complianceIntro}</p>
          </div>
          <button type="button" className="gabarito__close" aria-label={t.complianceClose} onClick={onClose}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>

        {insights.isPending ? (
          <p className="compliance__state" role="status">
            {t.complianceLoading}
          </p>
        ) : insights.isError || !data ? (
          <div className="compliance__state" role="alert">
            <span>{t.complianceError}</span>
            <button type="button" className="gabarito__action" onClick={() => void insights.refetch()}>
              {t.complianceRetry}
            </button>
          </div>
        ) : (
          <div className="compliance__body">
            {/* o resumo: o total e, numa barra só, como as respostas se dividem */}
            <div className="compliance__summary">
              <p className="compliance__total">
                <strong>{data.total}</strong>
                <span>{t.complianceKinds.total}</span>
              </p>
              <div className="compliance__split">
                <div className="compliance__bar" aria-hidden="true">
                  {kinds.map(([kind, , value]) => value > 0 && <span key={kind} className={`compliance__seg compliance__seg--${kind}`} style={{ flexGrow: value }} />)}
                </div>
                <dl className="compliance__legend">
                  {kinds.map(([kind, label, value]) => (
                    <div key={kind} className={`compliance__kind compliance__kind--${kind}`}>
                      <dt>{label}</dt>
                      <dd>
                        <strong>{value}</strong> {share(value, data.total)}%
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>

            <section className="compliance__section">
              <h3 className="compliance__heading">{t.complianceQueueTitle}</h3>
              {queue.length ? (
                <ol className="compliance__queue">
                  {queue.map((entry) => (
                    <QueueRow key={`${entry.kind}:${entry.key}:${entry.kind === "gap" ? (entry.basis ?? "") : ""}`} entry={entry} documents={docs} max={top} />
                  ))}
                </ol>
              ) : (
                <p className="compliance__empty">{t.complianceQueueEmpty}</p>
              )}
            </section>

            <div className="compliance__pair">
              {data.abstainedByReason.length > 0 && (
                <section className="compliance__section">
                  <h3 className="compliance__heading">{t.complianceReasonsTitle}</h3>
                  <Counts entries={data.abstainedByReason} labels={t.complianceReasons} tone="abstained" />
                </section>
              )}
              <section className="compliance__section">
                <h3 className="compliance__heading">{t.complianceAttemptsTitle}</h3>
                {data.attempts.length ? <Counts entries={data.attempts} labels={t.complianceAttempts} tone="refused" /> : <p className="compliance__empty">{t.complianceAttemptsEmpty}</p>}
              </section>
            </div>

            <p className="compliance__since">{t.complianceSince(data.window, formatDateTime(data.since, lang))}</p>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
