import { GAPS } from "../fixtures/documents";
import type { Gap, GapBasis } from "../fixtures/documents";
import { normalize } from "./text";

/**
 * LACUNAS DECLARADAS. Os dois motores (o da API e o de exemplo do navegador) usam os mesmos gatilhos e as mesmas frases:
 * pergunta sobre assunto que os documentos dizem não cobrir é "não sei", com encaminhamento e com o item que declara a
 * falta da regra em `Answer.basis`.
 */

export const GAP_NOTE = "Não vou chutar: uma pessoa do atendimento recebe sua pergunta com a anotação “regra ausente na base”.";

/** A lacuna que a pergunta toca, na ordem de GAPS, ou nenhuma. */
export function gapOf(question: string, gaps: readonly Gap[] = GAPS): Gap | undefined {
  const q = normalize(question);
  return gaps.find(
    (gap) => gap.triggers.some((trigger) => trigger.test(q)) && !(gap.exclude?.some((pattern) => pattern.test(q)) ?? false),
  );
}

/** O primeiro item da lista da lacuna cujo documento vale na data: `inForce` diz se vale. */
export function gapBasis(gap: Gap, inForce: (ref: string) => boolean): GapBasis | undefined {
  return gap.basis.find((basis) => inForce(basis.ref));
}
