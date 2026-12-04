import { useQuery } from "@tanstack/react-query";
import type { Lang } from "@app/contract";
import { API_MODE, api } from "../api";
import { useI18n } from "../i18n";

const LANGS: Lang[] = ["pt", "en"];

/**
 * Diz de onde a tela está tirando os dados: é a primeira coisa a olhar quando algo parece errado na demo. No rodapé
 * da conversa vira só uma bolinha na cor do estado; o texto continua lá para leitor de tela e ao passar o mouse.
 */
function StatusBadge() {
  const { t } = useI18n();
  const health = useQuery({ queryKey: ["health"], queryFn: api.getHealth, refetchInterval: 30_000 });

  const mock = API_MODE === "mock";
  const text = mock ? t.modeMock : health.isError ? t.healthDown : !health.data ? t.modeHttp : `${t.modeHttp} · ${health.data.data === "postgres" ? t.storePostgres : t.storeMemory}`;
  const state = mock || (!health.isError && !health.data) ? "" : health.isError ? " badge--bad" : " badge--ok";
  return (
    <span className={`badge${state}`} role={state ? "status" : undefined} title={text}>
      {text}
    </span>
  );
}

/**
 * O rodapé: o aviso de que tudo é fictício, o placar do gabarito (na conversa), o "Colocar no seu site" (fora de um
 * iframe), de onde vêm os dados e o idioma. `compact` é o da conversa, no celular: os links e o idioma numa linha, e
 * o aviso curto, numa linha só, embaixo.
 */
export function Footer({ compact = false, onGabarito, onEmbed }: { compact?: boolean; onGabarito?: () => void; onEmbed?: () => void }) {
  const { t, lang, setLang } = useI18n();
  return (
    <footer className={`footer${compact ? " footer--compact" : ""}`}>
      <span className="footer__disclaimer">{compact ? t.disclaimerShort : t.disclaimer}</span>
      {(onGabarito || onEmbed) && (
        <span className="footer__links">
          {onGabarito && (
            <button type="button" className="link footer__link" onClick={onGabarito}>
              {compact ? t.gabaritoShort : t.gabaritoTitle}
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
