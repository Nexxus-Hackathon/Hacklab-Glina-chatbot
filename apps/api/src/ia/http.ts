import { parseIaUnderstandResponse } from "@app/contract";
import type { IaUnderstandRequest, IaUnderstandResponse } from "@app/contract";
import { IaError } from "./client";
import type { IaClient } from "./client";

/**
 * O serviço de IA de verdade, na rede interna do Docker: POST `${IA_URL}/v1/understand`. O prazo vem no `signal`
 * (o fetch é cortado quando ele aborta); HTTP de erro e corpo fora do contrato viram `IaError`.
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
    if (!response.ok) throw new IaError("unavailable", `HTTP ${response.status}`);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (signal.aborted) throw new IaError("timeout", "deadline reached");
      throw new IaError("invalid", "response is not JSON");
    }
    const parsed = parseIaUnderstandResponse(body);
    if (!parsed.ok) throw new IaError("invalid", parsed.error);
    return parsed.value;
  }
}
