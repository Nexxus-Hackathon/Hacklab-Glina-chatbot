import type { Answer, Calculation, Citation } from "@app/contract";
import { useI18n } from "../i18n";
import { calculationLine, sourceLine, traceParts } from "../lib/source";

/**
 * A PROVA DA RESPOSTA, em texto: de onde ela saiu (documento, versão e item), a conta que o código fez e o rastro
 * (data de referência, versão da base e quem respondeu). Tudo vem da API; a tela só escreve os rótulos.
 */

const refOf = (c: Citation) => `${c.documentId}#${c.section}`;

/**
 * As fontes da resposta, uma por linha. Na mesa, cada linha é um botão que traz a folha daquele item para a frente
 * (`onShow`), e a da folha aberta fica marcada.
 */
export function Sources({ citations, front, onShow }: { citations: Citation[]; front?: number; onShow?: (index: number) => void }) {
  const { t } = useI18n();
  if (!citations.length) return null;
  return (
    <div className="sources">
      <span className="sources__label">{citations.length > 1 ? t.sourcesLabel : t.sourceLabel}</span>
      <ul className="sources__list">
        {citations.map((citation, i) => (
          <li key={refOf(citation)}>
            {onShow && citations.length > 1 ? (
              <button type="button" className="sources__item sources__item--button" aria-current={i === front || undefined} aria-label={t.sourceShow(citation.documentTitle, citation.section)} onClick={() => onShow(i)}>
                {sourceLine(t, citation)}
              </button>
            ) : (
              <span className="sources__item">{sourceLine(t, citation)}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A conta feita pelo código, escrita por extenso: de onde saiu o número da resposta. */
export function Calc({ calculation }: { calculation: Calculation }) {
  const { t, lang } = useI18n();
  return (
    <p className="calc">
      <span className="calc__label">{t.calcLabel}</span>
      <code className="calc__line">{calculationLine(calculation, lang)}</code>
    </p>
  );
}

/** O rastro: a data usada para a vigência, a versão da base e quem respondeu. Some quando a API não manda `meta`. */
export function Trace({ meta }: { meta: Answer["meta"] }) {
  const { t, lang } = useI18n();
  const parts = traceParts(t, meta, lang);
  if (!parts.length) return null;
  return (
    <p className="trace" aria-label={t.traceLabel} title={meta?.baseVersion ? t.traceBaseTitle(meta.baseVersion) : undefined}>
      {parts.join(" · ")}
    </p>
  );
}
