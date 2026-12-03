import { parseIaUnderstandResponse, prepare, ruleUnderstanding } from "@app/contract";
import type { IaUnderstandRequest, IaUnderstandResponse, SourceDocument } from "@app/contract";
import { IaError } from "./client";
import type { IaClient } from "./client";

export const RULE_BACKED_MODEL = "rule-backed";

/**
 * IA QUE ENTENDE COMO O MOTOR DE REGRAS: devolve, no formato do serviço de IA, o que o motor de regras decidiria
 * (itens, cobertura, conflito). Com ela, o caminho completo (pedido → conferência → montagem) tem de dar as mesmas
 * respostas do motor de regras: é a prova de que a montagem não muda nada. Sem rede.
 */
export class RuleBackedIa implements IaClient {
  readonly name = "rule-backed";
  readonly calls: IaUnderstandRequest[] = [];

  constructor(private readonly opts: { documents?: readonly SourceDocument[]; now?: () => Date } = {}) {}

  async understand(request: IaUnderstandRequest): Promise<IaUnderstandResponse> {
    this.calls.push(request);
    const now = this.opts.now ? this.opts.now() : new Date();
    const prepared = prepare(request.question, { id: request.requestId, now, referenceDate: request.referenceDate, documents: this.opts.documents });
    const understanding = ruleUnderstanding(prepared);
    const body = {
      status: "ok",
      ...understanding,
      // os itens que o motor de regras escolheu são os candidatos da busca dele
      retrieval: understanding.items.map((id) => ({ id, bm25: 1, dense: 0, rrf: 0 })),
      meta: { provider: "rules", model: RULE_BACKED_MODEL, latencyMs: 0, attempts: request.attempt, tried: [{ name: "rules", status: "ok" }] },
    };
    const parsed = parseIaUnderstandResponse(body);
    if (!parsed.ok) throw new IaError("invalid", parsed.error);
    return parsed.value;
  }
}
