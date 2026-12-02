import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { DocumentSummary } from "@app/contract";
import { useI18n } from "../i18n";
import { Lina } from "./Lina";

/** Enquanto a lista de documentos não chega, caem pastas sem nome. */
const BLANK: Pick<DocumentSummary, "id" | "title" | "version">[] = Array.from({ length: 5 }, (_, i) => ({ id: `blank-${i}`, title: "", version: "" }));

/**
 * A ABERTURA. As pastas caem na mesa, a Lina pisca e sorri, e aparecem o nome e a promessa dela. Some sozinha no
 * fim de `duration`, ou antes, com um clique ou uma tecla. Todos os tempos da animação são frações de `duration`.
 */
export function Splash({ duration, documents, onDone }: { duration: number; documents?: DocumentSummary[]; onDone: () => void }) {
  const { t } = useI18n();
  const [smiling, setSmiling] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const finish = () => done.current();
    const end = window.setTimeout(finish, duration);
    const smile = window.setTimeout(() => setSmiling(true), duration * 0.45);
    window.addEventListener("keydown", finish);
    return () => {
      window.clearTimeout(end);
      window.clearTimeout(smile);
      window.removeEventListener("keydown", finish);
    };
  }, [duration]);

  const folders = documents?.length ? documents : BLANK;
  return (
    <button type="button" className="splash" style={{ "--splash": `${duration}ms` } as CSSProperties} onClick={() => done.current()} aria-label={t.splashSkip}>
      <span className="splash__folders" aria-hidden="true">
        {folders.map((doc, i) => (
          <span key={doc.id} className="splash__folder" style={{ "--i": i, "--r": `${(i - 2) * 4}deg` } as CSSProperties}>
            <span className="folder__tag">{t.fictitious}</span>
            <span className="folder__title">{doc.title}</span>
            <span className="folder__version">{doc.version}</span>
          </span>
        ))}
      </span>
      <span className="splash__lina">
        <Lina size={120} halo look={{ mood: smiling ? "happy" : "idle", tone: "green", motion: "none" }} label={t.linaLabels.idle} />
      </span>
      <span className="splash__title">{t.appName}</span>
      <span className="splash__tagline">{t.splashTagline}</span>
    </button>
  );
}
