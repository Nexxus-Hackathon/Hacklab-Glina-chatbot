/**
 * LINHAS JSON DO REGISTRO. Cada resposta e cada evento de segurança vira uma linha JSON na saída padrão, fácil de
 * filtrar (`docker compose logs api | grep security_alert`) e de ler por outro programa.
 */

/** Recebe cada linha já como objeto. Os testes passam uma lista; a API escreve na saída padrão. */
export type LogSink = (line: Record<string, unknown>) => void;

/**
 * O objeto numa linha só. O JSON.stringify escapa quebra de linha e ESC; os de controle C1 e os separadores U+2028 e
 * U+2029 ele deixa passar, então saem escapados aqui: texto que veio do pedido não escreve linha falsa no log.
 */
export function jsonLine(line: Record<string, unknown>): string {
  return JSON.stringify(line).replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export const stdoutSink: LogSink = (line) => {
  process.stdout.write(`${jsonLine(line)}\n`);
};

/** Token do destino das linhas de resposta no módulo. Sem ele, a saída padrão. */
export const ANSWER_LOG = Symbol("ANSWER_LOG");
