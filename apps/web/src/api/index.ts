/**
 * PONTO ÚNICO DE DADOS DO FRONT.
 * As telas só importam `api` daqui. Para trocar exemplo por dado real, basta VITE_API_MODE=http e VITE_API_URL
 * apontando para a API. Nenhum componente muda.
 */
import type { Answer, AskRequest, DocumentSummary, Health } from "@app/contract";
import { httpApi } from "./http";
import { mockApi } from "./mock";

export interface AppApi {
  getHealth(): Promise<Health>;
  /** As pastas da mesa. */
  getDocuments(): Promise<DocumentSummary[]>;
  /** Manda a pergunta e devolve a resposta da Lina. */
  ask(req: AskRequest): Promise<Answer>;
}

export const API_MODE: "mock" | "http" = import.meta.env.VITE_API_MODE === "http" ? "http" : "mock";
export const api: AppApi = API_MODE === "http" ? httpApi : mockApi;
