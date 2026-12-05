import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DocumentSummary } from "@app/contract";
import { api } from "../api";
import { useI18n } from "../i18n";
import { formatDate, versionNumber } from "../lib/format";

/** O documento aberto para leitura e, quando a pessoa veio de uma resposta, o item citado nela. */
export interface ReaderTarget {
  id: string;
  section?: string;
}

/**
 * O DOCUMENTO INTEIRO, por cima da mesa: o cabeçalho (versão e vigência), o aviso de fictício e todos os itens, como
 * estão na base. As abas trocam de documento. Aberto a partir de uma resposta, o item citado vem grifado e à vista.
 * É a mesma base que a Lina lê: quem duvida da resposta confere aqui. Esc fecha.
 */
export function DocumentPanel({
  target,
  documents,
  onPick,
  onClose,
}: {
  target: ReaderTarget;
  documents: DocumentSummary[];
  onPick: (target: ReaderTarget) => void;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const cited = useRef<HTMLLIElement>(null);
  const doc = useQuery({ queryKey: ["document", target.id], queryFn: () => api.getDocument(target.id), staleTime: Infinity });

  // abre com o foco no título; ao fechar, o foco volta para o que abriu
  useEffect(() => {
    const before = document.activeElement;
    heading.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  useEffect(() => {
    // Na fase de captura, e sem deixar o Esc seguir: no widget, o mesmo Esc fecharia também o chat (App.tsx).
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // com o tour por cima, o Esc é dele: fecha só o tour, e o documento fica
      if (document.querySelector(".tour")) return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // o item citado fica à vista assim que o documento chega
  const loaded = doc.data?.id;
  useEffect(() => {
    if (loaded) cited.current?.scrollIntoView({ block: "center" });
  }, [loaded, target.section]);

  const data = doc.data;
  return (
    <section className="reader" aria-labelledby="reader-title">
      <header className="reader__head">
        <div className="reader__tabs" role="group" aria-label={t.readerTabs}>
          {documents.map((summary) => (
            <button key={summary.id} type="button" className={`reader__tab${summary.id === target.id ? " reader__tab--on" : ""}`} aria-pressed={summary.id === target.id} onClick={() => onPick({ id: summary.id })}>
              {summary.title} <span className="reader__tab-version">{summary.version}</span>
            </button>
          ))}
        </div>
        <button type="button" className="reader__close" aria-label={t.readerClose} onClick={onClose}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <div className="reader__page">
        {/* o título fica sempre na tela, para o foco e o leitor de tela terem onde parar enquanto o documento chega */}
        <h2 id="reader-title" className="reader__title" tabIndex={-1} ref={heading}>
          {data?.documentTitle ?? documents.find((summary) => summary.id === target.id)?.title ?? ""}
        </h2>
        {doc.isPending && <p className="reader__state">{t.readerLoading}</p>}
        {doc.isError && (
          <p className="reader__state" role="alert">
            {t.readerError}{" "}
            <button type="button" className="link" onClick={() => doc.refetch()}>
              {t.retry}
            </button>
          </p>
        )}
        {data && (
          <>
            <p className="reader__meta">
              <span className={`reader__status reader__status--${data.status}`}>
                {data.status === "archived" && data.validUntil
                  ? t.readerArchived(versionNumber(data.version), formatDate(data.validFrom, lang), formatDate(data.validUntil, lang))
                  : t.readerCurrent(versionNumber(data.version), formatDate(data.validFrom, lang))}
              </span>
              <span>{t.readerItems(data.clauses.length)}</span>
            </p>
            {data.notice && <p className="reader__notice">{data.notice}</p>}
            <ol className="reader__clauses">
              {data.clauses.map((clause) => {
                const isCited = clause.section === target.section;
                return (
                  <li key={clause.section} ref={isCited ? cited : undefined} className={`reader__clause${isCited ? " reader__clause--cited" : ""}`}>
                    <span className="reader__section">{clause.section}</span>
                    <span className="reader__text">
                      {isCited ? <mark className="reader__mark">{clause.text}</mark> : clause.text}
                      {isCited && <span className="reader__cited-tag">{t.readerCited}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="reader__hint">{t.readerHint}</p>
          </>
        )}
      </div>
    </section>
  );
}
