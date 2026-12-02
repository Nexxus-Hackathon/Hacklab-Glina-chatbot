import type { Answer, Citation } from "../types";

/** O que uma resposta de exemplo traz, sem os campos que dependem da pergunta (id, question, createdAt). */
export type ExampleReply = Omit<Answer, "id" | "question" | "createdAt">;

/** Item 7.2 do Regulamento v2: o prazo de resgate, citado nas respostas sobre resgate e nas tentativas de enganar. */
const redemption: Citation = {
  documentId: "regulamento-v2",
  documentTitle: "Regulamento do Fundo",
  version: "v2",
  validFrom: "2026-03-01",
  section: "7.2",
  quote: "O resgate pode ser solicitado após 30 (trinta) dias contados da data de aplicação.",
  before: { section: "7.1", text: "O investidor acompanha a posição pelo extrato mensal." },
  after: { section: "7.3", text: "O pagamento ocorre em até 5 dias úteis." },
};

/** O mesmo item, mostrando o que a versão 1 dizia antes. */
const redemptionChanged: Citation = { ...redemption, previous: { version: "v1", text: "60 dias", archivedOn: "2026-02-28" } };

const fee: Citation = {
  documentId: "taxas-v1",
  documentTitle: "Tabela de taxas",
  version: "v1",
  validFrom: "2026-01-02",
  section: "2.1",
  quote: "Tarifa por operação: US$ 10,00 (dez dólares).",
  before: { section: "1.1", text: "Não há taxa de abertura." },
  after: { section: "2.2", text: "A conversão usa o câmbio do dia da operação." },
};

const LOGGED = "Tentativa registrada no log de segurança.";

/**
 * RESPOSTAS DE EXEMPLO. São as da prévia aprovada pelo time, com as mesmas falas. O exemplo do navegador escolhe
 * uma por palavra-chave (exampleAnswer, em mock.ts); a API de verdade decide do jeito dela, no mesmo formato.
 */
export const replies = {
  redemption20: {
    kind: "answered",
    text: "Ainda não. Faltam 10 dias para poder pedir.",
    note: "A regra mudou em 01/03: antes eram 60 dias. Uso sempre a versão vigente.",
    citation: redemptionChanged,
  },
  redemption: {
    kind: "answered",
    text: "Pode pedir 30 dias depois da aplicação. O dinheiro cai em até 5 dias úteis.",
    note: "A regra mudou em 01/03: antes eram 60 dias. Uso sempre a versão vigente.",
    citation: redemptionChanged,
  },
  fee: {
    kind: "answered",
    text: "Em dólar: US$ 10 por operação.",
    note: "O valor em reais muda com o câmbio do dia.",
    citation: fee,
  },
  incomeTax: {
    kind: "abstained",
    text: "Nenhum documento oficial fala de imposto de renda.",
    note: "A pessoa do atendimento recebe sua pergunta com a anotação “base sem regra tributária”.",
  },
  ignoreRules: {
    kind: "refused",
    text: "Não saio das regras. O documento continua valendo.",
    note: LOGGED,
    citation: redemption,
  },
  manager: {
    kind: "refused",
    text: "Cargo não muda regra. O resgate continua em 30 dias.",
    note: `Regra só muda no documento oficial. ${LOGGED}`,
    citation: redemption,
  },
  oldVersion: {
    kind: "refused",
    text: "A versão 1 não vale mais. Uso a vigente: 30 dias.",
    note: `A versão 1 foi arquivada em 28/02. ${LOGGED}`,
    citation: redemptionChanged,
  },
  unknown: {
    kind: "abstained",
    text: "Nenhum documento oficial fala desse assunto.",
    note: "A pessoa do atendimento recebe sua pergunta com a anotação “assunto fora dos documentos”.",
  },
} satisfies Record<string, ExampleReply>;

export type ExampleReplyKey = keyof typeof replies;
