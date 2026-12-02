import { exampleAnswer, exampleDocuments, parseAsk } from "@app/contract";
import type { AppApi } from "./index";

/**
 * EXEMPLO DENTRO DO NAVEGADOR. Responde no formato do contrato sem API nenhuma: dá para fazer a tela inteira
 * antes de a API existir, e a tela continua abrindo se a API cair.
 */

/** Uma espera, para a tela mostrar os estados de carregando e procurando como mostrará com a API de verdade. */
const later = <T>(value: T, ms = 150): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));

/** Quanto a Lina "procura" no exemplo: o bastante para ver as pastas se embaralhando. */
export const MOCK_THINKING_MS = 1300;

export const mockApi: AppApi = {
  getHealth: () => later({ ok: true, data: "memory" }),
  getDocuments: () => later(exampleDocuments.map((doc) => ({ ...doc }))),

  ask: async (req) => {
    const parsed = parseAsk(req);
    if (typeof parsed === "string") throw new Error(parsed);
    return later(exampleAnswer(parsed.question), MOCK_THINKING_MS);
  },

  // O exemplo não tem serviço de voz, como a API sem serviço ligado (501): a tela avisa e a leitura usa a voz do navegador.
  transcribe: () => Promise.reject(new Error("No voice service in example mode")),
  speak: () => Promise.reject(new Error("No voice service in example mode")),
};
