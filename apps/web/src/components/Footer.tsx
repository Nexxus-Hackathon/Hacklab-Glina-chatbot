import { useQuery } from "@tanstack/react-query";
import type { Lang } from "@app/contract";
import { API_MODE, api } from "../api";
import { useI18n } from "../i18n";

const LANGS: Lang[] = ["pt", "en"];

/** Diz de onde a tela está tirando os dados: é a primeira coisa a olhar quando algo parece errado na demo. */
function StatusBadge() {
  const { t } = useI18n();
  const health = useQuery({ queryKey: ["health"], queryFn: api.getHealth, refetchInterval: 30_000 });

  if (API_MODE === "mock") return <span className="badge">{t.modeMock}</span>;
  if (health.isError) return <span className="badge badge--bad" role="status">{t.healthDown}</span>;
  if (!health.data) return <span className="badge">{t.modeHttp}</span>;
  return (
    <span className="badge badge--ok" role="status">
      {t.modeHttp} · {health.data.data === "postgres" ? t.storePostgres : t.storeMemory}
    </span>
  );
}

/**
 * O rodapé: o aviso de que tudo é fictício, o placar do gabarito (na conversa), o "Colocar no seu site" (fora de um
 * iframe), de onde vêm os dados e o idioma.
 */
export function Footer({ compact = false, onGabarito, onEmbed }: { compact?: boolean; onGabarito?: () => void; onEmbed?: () => void }) {
  const { t, lang, setLang } = useI18n();
  return (
    <footer className={`footer${compact ? " footer--compact" : ""}`}>
      <span className="footer__disclaimer">{t.disclaimer}</span>
      {(onGabarito || onEmbed) && (
        <span className="footer__links">
          {onGabarito && (
            <button type="button" className="link footer__link" onClick={onGabarito}>
              {t.gabaritoTitle}
            </button>
          )}
          {onEmbed && (
            <button type="button" className="link footer__link" onClick={onEmbed}>
              {t.embedLink}
            </button>
          )}
        </span>
      )}
      <span className="footer__tools">
        <StatusBadge />
        <span className="lang" role="group" aria-label={t.languageGroup}>
          {LANGS.map((code) => (
            <button key={code} type="button" className={`lang__option${code === lang ? " lang__option--active" : ""}`} aria-pressed={code === lang} onClick={() => setLang(code)}>
              {code.toUpperCase()}
            </button>
          ))}
        </span>
      </span>
    </footer>
  );
}
