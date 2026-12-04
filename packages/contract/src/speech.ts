import { LIMITS } from "./validate";

/**
 * O que o "Ouvir" lê de uma resposta: o texto e a observação, se houver, até o limite do serviço de voz, cortado em
 * palavra inteira. A tela manda este texto a POST /voice/speak, e a API só lê em voz alta o que ela mesma anotou com
 * esta função ao responder a pergunta: por isso a conta fica no contrato, igual nos dois lados.
 */
export function spokenText(answer: { text: string; note?: string }): string {
  const text = [answer.text, answer.note].filter(Boolean).join(" ").trim();
  if (text.length <= LIMITS.speak) return text;
  const cut = text.slice(0, LIMITS.speak);
  const space = cut.lastIndexOf(" ");
  return (space > LIMITS.speak / 2 ? cut.slice(0, space) : cut).trim();
}
