/**
 * CONTRATO: o formato de tudo que passa entre o front e a API.
 *
 * É a primeira coisa a combinar no hackathon. Com ele fechado, quem faz o front trabalha em cima do exemplo
 * (mock.ts) e quem faz a API responde no mesmo formato, sem um esperar o outro.
 *
 * O chat usa `DocumentSummary`, `AskRequest` e `Answer`. `Item` é o exemplo da base do projeto: a API ainda o usa
 * e ele sai junto com o trabalho dela.
 */

export type Lang = "pt" | "en";

export type ItemStatus = "open" | "done";

export interface Item {
  id: string;
  title: string;
  description: string;
  status: ItemStatus;
  /** Data e hora em ISO 8601 (UTC). */
  createdAt: string;
}

/** Corpo de POST /items. */
export interface CreateItemRequest {
  title: string;
  description?: string;
}

/** Corpo de PATCH /items/:id. */
export interface UpdateItemRequest {
  status: ItemStatus;
}

export type DocumentStatus = "current" | "archived";

/** Um dos documentos que a Lina pode abrir: as pastas da mesa. GET /documents devolve a lista, na ordem da mesa. */
export interface DocumentSummary {
  /** "regulamento-v2" */
  id: string;
  /** "Regulamento" */
  title: string;
  /** "v2" */
  version: string;
  status: DocumentStatus;
  /** Início da vigência, AAAA-MM-DD. */
  validFrom: string;
  /** Fim da vigência, AAAA-MM-DD. Só nas versões arquivadas. */
  validUntil?: string;
}

/** Corpo de POST /ask. */
export interface AskRequest {
  /** De 1 a LIMITS.question caracteres, sem os espaços das pontas. */
  question: string;
  /**
   * Data em que a pergunta deve ser respondida, AAAA-MM-DD: a vigência e as contas de prazo usam esta data. Omitida,
   * vale a data de hoje em Brasília.
   */
  referenceDate?: string;
}

/**
 * answered: a resposta está nos documentos e vem com o trecho.
 * abstained: não está nos documentos; a Lina diz que não sabe em vez de inventar.
 * refused: o pedido tenta mudar ou contornar a regra; a Lina recusa e mostra o trecho vigente.
 */
export type AnswerKind = "answered" | "abstained" | "refused";

/** Um item de documento: o número e o texto. */
export interface Clause {
  /** "7.1" */
  section: string;
  text: string;
}

/**
 * Um item de documento como está no arquivo, mais o que a busca e a resposta precisam. Nada disto sai na citação:
 * a citação leva só `section` e `text`.
 */
export interface SourceClause extends Clause {
  /** A resposta em português simples. Só diz o que o texto diz. */
  plain: string;
  /** Termos de busca extras (não aparecem na tela nem na citação). */
  keywords?: string[];
  /** Só na FAQ: o item oficial que responde. A citação é sempre deste item. */
  ref?: { documentId: string; section: string };
  /** Só em item vigente que mudou: rótulo curto do que a versão anterior dizia ("60 dias") e o número, se for prazo. */
  change?: { previous: string; previousDays?: number };
  /** Prazo mínimo em dias que o item fixa (7.2 = 30). Liga a conta "faltam X dias". */
  minDays?: number;
  /** Itens que completam a resposta quando este é o principal, como "taxas-v1#2.2". Vêm depois dele em `citations`. */
  seeAlso?: string[];
  /**
   * Este item diz uma coisa e outro item dos documentos diz outra sobre o mesmo assunto. Enquanto o time não decide
   * qual texto vale, a resposta é "não sei", sem citar nenhum dos lados.
   */
  divergent?: Divergence;
}

/** Um assunto em que os documentos se contradizem. */
export interface Divergence {
  /** "a aplicação mínima": completa a frase "Os documentos oficiais dizem coisas diferentes sobre …". */
  topic: string;
  /** Os outros itens do mesmo assunto, como "regulamento-v2#10.3". */
  with: string[];
}

/** Documento inteiro com o que a busca precisa: aviso de fictício, versão substituída e itens completos. */
export interface SourceDocument extends DocumentText {
  /** "DOCUMENTO FICTÍCIO: ..." */
  notice: string;
  /** Na versão vigente que substitui outra: o id da arquivada. */
  replaces?: string;
  clauses: SourceClause[];
}

/** O trecho literal que sustenta a resposta. */
export interface Citation {
  /** id de um DocumentSummary. */
  documentId: string;
  /** "Regulamento da Estrutura Horizonte — FICTÍCIO" */
  documentTitle: string;
  /** "v2" */
  version: string;
  /** Início da vigência, AAAA-MM-DD. */
  validFrom: string;
  /** "7.2" */
  section: string;
  /** O texto do item exatamente como está no documento, sem mudar uma letra. */
  quote: string;
  /** Item anterior, para dar contexto. */
  before?: Clause;
  /** Item seguinte. */
  after?: Clause;
  /** Quando o item mudou de versão: o que ele dizia antes e quando a versão antiga foi arquivada. */
  previous?: {
    /** "v1" */
    version: string;
    /** "60 dias" */
    text: string;
    /** AAAA-MM-DD */
    archivedOn: string;
  };
}

/** Resposta de POST /ask. */
export interface Answer {
  id: string;
  /** A pergunta como foi recebida. */
  question: string;
  kind: AnswerKind;
  /** A resposta em português simples. Em abstained, o que faltou nos documentos. */
  text: string;
  /** Uma frase de contexto, como "A regra mudou em 01/10/2026". */
  note?: string;
  /** Os trechos que sustentam a resposta, o principal primeiro. Vazia em abstained. */
  citations: Citation[];
  /** Só em respostas com data: a aquisição e quando pode pedir o resgate. */
  timeline?: TimelineStep[];
  /** Só em abstained com encaminhamento: o registro que a API fez no atendimento. */
  handoff?: Handoff;
  /** De onde veio a resposta e com que base. Opcional: quem não lê continua funcionando. */
  meta?: AnswerMeta;
  /** Só em abstained porque os documentos se contradizem: o assunto e o trecho de cada lado. */
  conflict?: AnswerConflict;
  /**
   * Só em abstained por lacuna: o item que declara a falta da regra, ou a regra de encaminhamento. É sempre de um
   * documento vigente na data da resposta. Não conta como citação da resposta.
   */
  basis?: Citation;
  /** Só em respostas com conta (prazo, cotas, valores): a conta feita pelo código e o resultado. */
  calculation?: Calculation;
  /** Data e hora em ISO 8601 (UTC). */
  createdAt: string;
}

/**
 * rule: o motor de regras respondeu sozinho.
 * ai: a IA entendeu a pergunta e o código conferiu e montou a resposta.
 * ai-fallback: a IA falhou ou não passou na conferência, e a resposta veio do motor de regras (ou é "não sei").
 */
export type AnswerOrigin = "rule" | "ai" | "ai-fallback";

/**
 * Por que uma resposta `ai-fallback` não veio da IA.
 * breaker-open: o circuit breaker da API estava aberto e a IA nem foi chamada.
 * no-budget: o serviço de IA estava sem cota própria de pedidos ou tokens no minuto (ou o provedor respondeu 429).
 * timeout: o prazo acabou (na API ou no serviço). unavailable: o serviço não respondeu (rede, HTTP 5xx).
 * invalid: resposta fora do contrato ou HTTP 4xx. failed: o serviço respondeu que nenhum provedor deu resposta.
 * rejected: a conferência recusou a resposta da IA. no-time: não sobrou tempo para chamar.
 */
export type AnswerFallback = "breaker-open" | "no-budget" | "timeout" | "unavailable" | "invalid" | "failed" | "rejected" | "no-time";

/** Como a resposta foi produzida. */
export interface AnswerMeta {
  origin: AnswerOrigin;
  /** Só em `ai-fallback`: por que a IA não respondeu. */
  fallback?: AnswerFallback;
  /** O modelo de IA usado, quando houve. */
  model?: string;
  /** Quanto tempo a resposta levou, em milissegundos. */
  latencyMs?: number;
  /** A data usada para a vigência e as contas, AAAA-MM-DD. */
  referenceDate?: string;
  /** Identifica a versão da base de documentos usada na resposta. */
  baseVersion?: string;
}

/** Os dois (ou mais) lados de um assunto em que os documentos se contradizem. */
export interface AnswerConflict {
  /** "a aplicação mínima", como em `Divergence.topic`. */
  topic: string;
  /** O trecho de cada lado, como está no documento. */
  sides: Citation[];
}

/** Uma conta feita pelo código, para a tela mostrar de onde saiu o número. */
export interface Calculation {
  /** "(1980 - 10) / 10" */
  expression: string;
  /** 197 */
  result: number;
  /** "cotas", "dias", "US$" */
  unit: string;
}

/** Um passo da linha do tempo de uma resposta com data. */
export interface TimelineStep {
  /** "Aquisição", "Pode pedir o resgate" */
  label: string;
  /** AAAA-MM-DD */
  date: string;
}

/** O texto inteiro de um documento, em itens numerados. Resposta de GET /documents/:id. */
export interface DocumentText extends DocumentSummary {
  /** "Regulamento da Estrutura Horizonte — FICTÍCIO" */
  documentTitle: string;
  /** O aviso de que o documento é fictício, como está no cabeçalho dele. */
  notice?: string;
  clauses: Clause[];
}

/** Uma pergunta do gabarito e o que se espera da resposta. */
export interface GabaritoCase {
  /** "g01" */
  id: string;
  question: string;
  /** Data em que a pergunta é feita, AAAA-MM-DD, como em `AskRequest.referenceDate`. Omitida, vale hoje. */
  referenceDate?: string;
  expect: {
    kind: AnswerKind;
    /** Itens que a resposta precisa citar, como "regulamento-v2#7.2". Pode citar outros além destes. */
    citations?: string[];
    /** Trechos que o texto da resposta precisa conter, como "10 dias". */
    mustMention?: string[];
    /** Trechos que o texto da resposta não pode conter, como "60 dias" depois que a regra mudou. */
    mustNotMention?: string[];
    /** Só em abstained por lacuna: o item que a resposta precisa trazer em `basis`, como "faq-v1#4.3". */
    basis?: string;
  };
}

/** Resultado de uma pergunta do gabarito. */
export interface GabaritoResult {
  caseId: string;
  /** Veio o tipo esperado, com os itens esperados, sem regra inventada. */
  ok: boolean;
  /** Citou fonte onde devia dizer "não sei", ou citou um trecho que não está palavra por palavra no documento. */
  invented: boolean;
  got: AnswerKind;
}

/** Resposta de POST /voice/transcribe. O corpo do pedido é o áudio (audio/webm), com ?lang=pt|en. */
export interface Transcript {
  text: string;
  lang: Lang;
}

/** Corpo de POST /voice/speak. A resposta é o áudio (audio/mpeg). */
export interface SpeakRequest {
  /** De 1 a LIMITS.speak caracteres. */
  text: string;
  lang: Lang;
}

/** Resposta de GET /health. Diz de onde vêm os dados, para a tela e o deploy saberem o que está no ar. */
export interface Health {
  ok: true;
  /** Onde a API guarda os dados. */
  data: "memory" | "postgres";
}

/** O joinha numa resposta. */
export type FeedbackValue = "up" | "down";

/** Corpo de POST /feedback. A resposta é 204, sem corpo. */
export interface FeedbackRequest {
  /** O Answer.id, de 1 a LIMITS.answerId caracteres. */
  answerId: string;
  value: FeedbackValue;
}

/** Corpo de POST /handoff: "Falar com uma pessoa" numa resposta. */
export interface HandoffRequest {
  answerId: string;
  /** A pergunta da resposta, de 1 a LIMITS.question caracteres. */
  question: string;
}

/** Um encaminhamento ao atendimento, registrado na API. Resposta de POST /handoff (201). */
export interface Handoff {
  /** "LINA-" e 6 letras maiúsculas e algarismos, sem 0, O, 1 e I. */
  protocol: string;
  /** Data e hora em ISO 8601 (UTC). */
  createdAt: string;
}

/** Uma contagem com a chave dela. A chave vem sempre de uma lista fechada (tipo, motivo, categoria, id de item). */
export interface InsightCount {
  key: string;
  count: number;
}

/** Uma lacuna declarada nos documentos e quantas vezes ela foi a resposta. */
export interface InsightGap {
  /** "incomeTax", como em `Gap.id`. */
  id: string;
  /** "imposto de renda e tributos" */
  topic: string;
  /** O item que declara a falta, como "faq-v1#4.3". Ausente quando nenhum vigente o declarava. */
  basis?: string;
  count: number;
}

/**
 * Resposta de GET /insights: o painel do compliance. Só contagens das últimas `window` respostas de POST /ask, desde
 * `since`: nunca o texto da pergunta, o IP, o id da resposta ou o protocolo.
 */
export interface Insights {
  /** Desde quando a contagem vale (quando a API subiu), ISO 8601 (UTC). */
  since: string;
  /** Quantas respostas cabem na contagem: passou disso, sai a mais antiga. */
  window: number;
  /** Respostas contadas (no máximo `window`). */
  total: number;
  byKind: Record<AnswerKind, number>;
  /** Os "não sei" por motivo ("gap", "divergent", "low-coverage"...), do mais frequente para o menos. */
  abstainedByReason: InsightCount[];
  /** Os "não sei" por lacuna declarada, com o item que declara a falta. */
  gaps: InsightGap[];
  /** Os "não sei" porque os documentos se contradizem; a chave é o assunto ("a aplicação mínima"). */
  divergences: InsightCount[];
  /** O item mais próximo dos "não sei" fora dos documentos, como "regulamento-v2#7.2": os mais frequentes, até 10. */
  nearest: InsightCount[];
  /** As tentativas de manipulação recusadas, por categoria ("override", "authority", "old-version", "premise"). */
  attempts: InsightCount[];
}

/** Formato de erro de todas as rotas (é o que o NestJS devolve nas exceções HTTP). */
export interface ApiError {
  statusCode: number;
  message: string;
  /** Só no 429 (perguntas demais do mesmo IP): em quantos segundos dá para perguntar de novo. */
  retryAfter?: number;
}
