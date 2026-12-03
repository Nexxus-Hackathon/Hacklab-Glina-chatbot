import { parseIaUnderstandResponse } from "@app/contract";
import type { IaUnderstandRequest, IaUnderstandResponse } from "@app/contract";
import { IA_MAX_BODY_BYTES, IaError } from "./client";
import type { IaClient } from "./client";

/**
 * O serviço de IA de verdade, na rede interna do Docker: POST `${IA_URL}/v1/understand`. O prazo vem no `signal`
 * (o fetch é cortado quando ele aborta). Erro de rede e HTTP 5xx viram `IaError("unavailable")`; HTTP 4xx, corpo
 * maior que 64 KB ou fora do contrato viram `IaError("invalid")`.
 */
export class HttpIaClient implements IaClient {
  readonly name = "http";
  private readonly url: string;

  constructor(
    baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.url = `${baseUrl.replace(/\/+$/, "")}/v1/understand`;
  }

  async understand(request: IaUnderstandRequest, signal: AbortSignal): Promise<IaUnderstandResponse> {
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
    const parsed = parseIaUnderstandResponse(body);
    if (!parsed.ok) throw new IaError("invalid", parsed.error);
    return parsed.value;
  }
}
