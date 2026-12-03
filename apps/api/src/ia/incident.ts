import { parseIaIncidentResponse } from "@app/contract";
import type { IaIncidentRequest, IaIncidentResponse } from "@app/contract";
import { IA_MAX_BODY_BYTES, IaError } from "./client";
import { iaConfigFrom } from "./engine";

/**
 * CLIENTE HTTP DE INCIDENTE (POST ${IA_URL}/v1/incident).
 *
 * Manda o resumo agregado de segurança (sem logs crus, IP completo ou pergunta) para a IA reescrever as frases do
 * alerta dentro do prazo pedido. Erro de rede e HTTP 5xx viram `IaError("unavailable")`; HTTP 4xx, corpo maior que
 * 64 KB ou fora do contrato viram `IaError("invalid")`.
 */
export interface IncidentIaClient {
  readonly name: string;
  rewrite(request: IaIncidentRequest, signal: AbortSignal): Promise<IaIncidentResponse>;
}

export class HttpIncidentIaClient implements IncidentIaClient {
  readonly name = "http";
  private readonly url: string;

  constructor(
    baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.url = `${baseUrl.replace(/\/+$/, "")}/v1/incident`;
  }

  async rewrite(request: IaIncidentRequest, signal: AbortSignal): Promise<IaIncidentResponse> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw new IaError("timeout", "deadline reached");
      throw new IaError("unavailable", error instanceof Error ? error.message : "request failed");
    }
    if (response.status >= 500) throw new IaError("unavailable", `HTTP ${response.status}`);
    if (!response.ok) throw new IaError("invalid", `HTTP ${response.status}`);
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > IA_MAX_BODY_BYTES) throw new IaError("invalid", "response body is too large");
    let text: string;
    try {
      text = await response.text();
    } catch {
      if (signal.aborted) throw new IaError("timeout", "deadline reached");
      throw new IaError("unavailable", "response body could not be read");
    }
    if (Buffer.byteLength(text, "utf8") > IA_MAX_BODY_BYTES) throw new IaError("invalid", "response body is too large");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new IaError("invalid", "response is not JSON");
    }
    const parsed = parseIaIncidentResponse(body);
    if (!parsed.ok) throw new IaError("invalid", parsed.error);
    return parsed.value;
  }
}

/** Cria o cliente HTTP quando `LLM_ENABLED=1` e há `IA_URL` (vazio usa o padrão `http://ia:8000` do compose). */
export function incidentIaClientFromEnv(env: Record<string, string | undefined> = process.env): IncidentIaClient | undefined {
  const config = iaConfigFrom(env);
  if (!config.enabled) return undefined;
  return new HttpIncidentIaClient(config.url);
}
