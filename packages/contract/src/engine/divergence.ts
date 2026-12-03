import type { Divergence } from "../types";

/**
 * RESPOSTA PARA DOCUMENTOS QUE SE CONTRADIZEM. Os dois motores (o da API e o de exemplo do navegador) usam as mesmas
 * frases: a Lina diz que os documentos divergem, não escolhe lado e não cita nenhum dos trechos.
 */

export const DIVERGENT_NOTE = "Uma pessoa do atendimento recebe sua pergunta com a anotação “documentos divergentes”.";

export function divergentText({ topic }: Divergence): string {
  return `Os documentos oficiais dizem coisas diferentes sobre ${topic}. Não escolho um lado: a equipe responsável pelos documentos vai decidir qual texto vale.`;
}
