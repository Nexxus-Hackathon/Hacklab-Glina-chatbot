import { useState } from "react";
import type { CSSProperties } from "react";
import type { Citation, DocumentSummary, TimelineStep } from "@app/contract";
import { useI18n } from "../i18n";
import { formatDate, formatDayMonth, versionNumber } from "../lib/format";

/**
 * O PAPEL DA MESA: as pastas dos documentos, a folha aberta com o trecho grifado e a pasta vazia de quando a Lina
 * não sabe. A web e o celular usam as mesmas peças; `compact` é a versão que cabe dentro de uma resposta.
 * Para repetir a animação de chegada, quem usa troca a `key`.
 */

type FolderMotion = "fan" | "shuffle";

const refOf = (c: Citation) => `${c.documentId}#${c.section}`;

/** As pastas da mesa, levemente tortas, uma ao lado da outra. Com `onOpen`, cada pasta é um botão que abre o documento. */
export function Folders({ documents, motion, onOpen }: { documents: DocumentSummary[]; motion: FolderMotion; onOpen?: (id: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="folders">
      {documents.map((doc, i) => {
        const style = { "--r": `${(i - (documents.length - 1) / 2) * 3}deg`, "--i": i } as CSSProperties;
        const inside = (
          <>
            <span className="folder__tag">{t.fictitious}</span>
            <span className="folder__title">{doc.title}</span>
            <span className="folder__version">{t.folderVersion(doc.version, doc.status === "archived")}</span>
          </>
        );
        return onOpen ? (
          <button key={doc.id} type="button" className={`folder folder--${motion} folder--open`} style={style} aria-label={t.readerOpen(doc.title, doc.version)} onClick={() => onOpen(doc.id)}>
            {inside}
          </button>
        ) : (
          <div key={doc.id} className={`folder folder--${motion}`} style={style}>
            {inside}
          </div>
        );
      })}
    </div>
  );
}

/** A folha do documento: o item anterior, o item citado com o trecho grifado, o seguinte e o carimbo. */
/** O título do documento já diz que ele é fictício? Os do kit terminam com "— FICTÍCIO", e aí o selo não se repete. */
const marked = (title: string, seal: string) => title.toLocaleUpperCase("pt-BR").includes("FICTÍCIO") || title.toLocaleUpperCase("pt-BR").includes(seal);

export function Sheet({ citation, refused, compact = false, onOpen }: { citation: Citation; refused: boolean; compact?: boolean; onOpen?: (citation: Citation) => void }) {
  const { t, lang } = useI18n();
  const previous = citation.previous;
  return (
    <article className={`sheet${compact ? " sheet--compact" : ""}${marked(citation.documentTitle, t.fictitious) ? " sheet--marked" : ""}`} aria-label={t.sheetLabel(citation.documentTitle, citation.section)}>
      <div className="sheet__meta">
        <span>{t.sheetMeta(versionNumber(citation.version), formatDayMonth(citation.validFrom, lang))}</span>
        {!marked(citation.documentTitle, t.fictitious) && <span className="sheet__fictitious">{t.fictitious}</span>}
      </div>
      <h2 className="sheet__title">{citation.documentTitle}</h2>
      {citation.before && (
        <p className="sheet__clause">
          {citation.before.section} {citation.before.text}
        </p>
      )}
      <p className="sheet__cited">
        <strong>{citation.section}</strong> <mark className="sheet__mark">{citation.quote}</mark>
      </p>
      {citation.after && (
        <p className="sheet__clause">
          {citation.after.section} {citation.after.text}
        </p>
      )}
      {onOpen && (
        <button type="button" className="sheet__open" onClick={() => onOpen(citation)}>
          {t.readerSee}
        </button>
      )}
      <span className={`sheet__stamp${refused ? " sheet__stamp--kept" : ""}`}>{refused ? t.stampKept : t.stampCurrent}</span>
      {previous && (
        // rótulo curto ("60 dias") é uma etiqueta colada na borda; texto inteiro do item antigo vai dentro da folha
        <span className={`sheet__previous${previous.text.length > 40 ? " sheet__previous--long" : ""}`}>
          {t.previousVersion(versionNumber(previous.version))} <s>{previous.text}</s> {t.archivedOn(formatDayMonth(previous.archivedOn, lang))}
        </span>
      )}
    </article>
  );
}

/**
 * Quando a resposta não está nos documentos: a pasta vazia e, se a API registrou o atendimento, o cartão dele com o
 * protocolo. Sem `protocol` (uma data que não existe, por exemplo), só a pasta com o motivo. Com `conflict`, os
 * documentos se contradizem nesse assunto, e a pasta leva o carimbo disso. Com `basis`, a resposta é uma lacuna: o
 * item que diz que a regra não existe aparece com o trecho literal, como o que a base diz sobre o assunto, sem grifo
 * nem carimbo, porque não é citação da resposta. Com `sides`, os trechos que se contradizem aparecem um ao lado do
 * outro, cada um com o documento e o item, sem grifo: mostrar os dois não é escolher um.
 */
export function EmptyFolder({
  reason,
  note,
  compact = false,
  protocol,
  conflict = false,
  basis,
  sides,
}: {
  reason: string;
  note?: string;
  compact?: boolean;
  protocol?: string;
  conflict?: boolean;
  basis?: Citation;
  sides?: Citation[];
}) {
  const { t } = useI18n();
  return (
    <div className={`empty${compact ? " empty--compact" : ""}${basis || sides?.length ? " empty--evidence" : ""}`}>
      <div className="empty__folder">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 7h6l2 2h10v10H3z" />
        </svg>
        <span className="empty__text">
          <strong>{t.emptyFolder}</strong>
          <span>{reason}</span>
        </span>
        {conflict && <span className="empty__stamp">{t.stampConflict}</span>}
      </div>
      {basis && (
        <div className="empty__basis">
          <span className="empty__tag">{t.basisTag}</span>
          <p className="empty__ref">{t.basisRef(basis.documentTitle, basis.section)}</p>
          <blockquote className="empty__quote">{basis.quote}</blockquote>
        </div>
      )}
      {sides && sides.length > 0 && (
        <div className="empty__basis empty__sides">
          <span className="empty__tag">{t.conflictTag}</span>
          {sides.map((side) => (
            <figure key={refOf(side)} className="empty__side">
              <figcaption className="empty__ref">{t.basisRef(side.documentTitle, side.section)}</figcaption>
              <blockquote className="empty__quote">{side.quote}</blockquote>
            </figure>
          ))}
        </div>
      )}
      {protocol && (
        <div className="empty__card">
          <span className="empty__tag">{t.handoffTag}</span>
          <p className="empty__title">{t.handoffTitle}</p>
          {note && !compact && <p className="empty__note">{note}</p>}
          <p className="empty__protocol">{t.handoffProtocol(protocol)}</p>
        </div>
      )}
    </div>
  );
}

/**
 * As folhas de uma resposta, empilhadas na mesa: a da frente aberta, com grifo e carimbo; as outras logo atrás,
 * deslocadas, cada uma com o nome do documento e o item na borda. Clicar numa folha de trás a traz para a frente.
 * Quem usa pode mandar na folha da frente (`front` e `onFront`), para a lista de fontes ao lado abrir a mesma folha.
 */
export function SheetStack({
  citations,
  refused,
  front: chosen,
  onFront,
  onOpen,
}: {
  citations: Citation[];
  refused: boolean;
  front?: number;
  onFront?: (index: number) => void;
  onOpen?: (citation: Citation) => void;
}) {
  const { t } = useI18n();
  const [own, setOwn] = useState(0);
  const front = chosen ?? own;
  const setFront = onFront ?? setOwn;
  const current = citations[front] ?? citations[0];
  // até 3 folhas aparecem atrás; a mais próxima da frente fica por cima
  const behind = citations.map((c, i) => ({ c, i })).filter(({ i }) => i !== front).slice(0, 3);
  return (
    <div className="stack" style={{ "--behind": behind.length } as CSSProperties}>
      {behind.map(({ c, i }, depth) => (
        <button
          key={refOf(c)}
          type="button"
          className="stack__back"
          style={{ "--d": depth + 1 } as CSSProperties}
          aria-label={t.bringToFront(c.documentTitle, c.section)}
          onClick={() => setFront(i)}
        >
          <span className="stack__label">
            <strong>{c.documentTitle}</strong> v{versionNumber(c.version)} · {c.section}
          </span>
        </button>
      ))}
      <div className="stack__front" key={refOf(current)}>
        <Sheet citation={current} refused={refused} onOpen={onOpen} />
      </div>
    </div>
  );
}

/** A linha do tempo de uma resposta com data: a aquisição das cotas e a partir de quando pode pedir o resgate. */
export function Timeline({ steps, compact = false }: { steps: TimelineStep[]; compact?: boolean }) {
  const { t, lang } = useI18n();
  return (
    <ol className={`timeline${compact ? " timeline--compact" : ""}`} aria-label={t.timelineLabel}>
      {steps.map((step) => (
        <li key={step.label} className="timeline__step">
          <span className="timeline__dot" aria-hidden="true" />
          <span className="timeline__date">{formatDate(step.date, lang)}</span>
          <span className="timeline__label">{t.timelineStep(step.label)}</span>
        </li>
      ))}
    </ol>
  );
}
