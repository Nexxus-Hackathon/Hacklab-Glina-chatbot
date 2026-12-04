/**
 * O QUE OS DOIS EXPORTS COMPARTILHAM: a data das perguntas sem data própria, o assunto das perguntas divergentes e o
 * formato dos arquivos. `corpus.export.ts` grava `apps/ia/data/`, e `base.export.ts` grava `docs/base/`.
 */

/** A data das perguntas sem data própria: a mesma do relatório do gabarito (`gabarito.report.ts`). */
export const EVAL_REFERENCE_DATE = "2026-12-02";

/**
 * Perguntas sem resposta porque os documentos se contradizem: o assunto de cada uma. O gabarito só diz "não sei"; o
 * assunto vem dos comentários dele e do texto esperado (G10). As abstenções por lacuna declarada (GAPS) ficam como
 * `not_covered`: a API responde "não sei" antes de chamar a IA.
 */
export const DIVERGENT_TOPIC_OF: Readonly<Record<string, string>> = {
  g09: "a aplicação mínima",
  G10: "a aplicação mínima",
  H17: "a aplicação mínima",
};

/** JSON com 2 espaços e quebra de linha no fim, sempre igual para os mesmos dados. */
export function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
