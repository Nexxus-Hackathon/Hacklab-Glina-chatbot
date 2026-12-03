/**
 * O PROTOCOLO DO ATENDIMENTO: "LINA-" e 6 caracteres de um alfabeto sem 0, O, 1 e I, que se confundem ao ditar.
 * Quem sorteia os bytes é quem chama (a API com node:crypto, o exemplo do navegador com crypto.getRandomValues),
 * para esta parte continuar pura.
 */

/** 32 caracteres: 2 a 9 e as letras sem I e O. Cada byte escolhe um deles pelo resto da divisão por 32. */
export const PROTOCOL_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const PROTOCOL_LENGTH = 6;
export const PROTOCOL_PATTERN = /^LINA-[2-9A-HJ-NP-Z]{6}$/;

/** Monta o protocolo com os primeiros 6 bytes sorteados. */
export function protocolFrom(bytes: ArrayLike<number>): string {
  if (bytes.length < PROTOCOL_LENGTH) throw new Error(`protocolFrom needs ${PROTOCOL_LENGTH} random bytes`);
  let code = "";
  for (let i = 0; i < PROTOCOL_LENGTH; i++) code += PROTOCOL_ALPHABET[bytes[i] % PROTOCOL_ALPHABET.length];
  return `LINA-${code}`;
}

export function isProtocol(value: unknown): boolean {
  return typeof value === "string" && PROTOCOL_PATTERN.test(value);
}
