import type { Clause, DocumentSummary, DocumentText } from "../types";

/**
 * DOCUMENTOS DE EXEMPLO, INTEIROS. São fictícios, como o cenário do desafio: os 5 documentos que a Lina pode abrir,
 * em itens numerados, na ordem das pastas da mesa. O motor de exemplo (engine.ts) só cita texto daqui, palavra por
 * palavra. A API de verdade carrega os dela no mesmo formato.
 */

/** Os itens que o Regulamento tem nas duas versões. Só o 7.2 mudou, e a versão 2 ganhou o 7.4. */
const regulationClauses = (redemptionDays: string): Clause[] => [
  { section: "1.1", text: "Este regulamento rege o Fundo Lina Renda Fixa, um fundo fictício usado nesta demonstração." },
  { section: "1.2", text: "O fundo investe em títulos públicos federais e em títulos de renda fixa de baixo risco." },
  { section: "2.1", text: "A aplicação mínima é de R$ 100,00 (cem reais)." },
  { section: "2.2", text: "A aplicação é feita por transferência da conta do investidor na plataforma." },
  { section: "2.3", text: "A aplicação usa o valor da cota do dia útil seguinte ao recebimento do dinheiro." },
  { section: "3.1", text: "A taxa de administração é de 1% (um por cento) ao ano sobre o patrimônio do fundo, cobrada todo dia de forma proporcional." },
  { section: "3.2", text: "O fundo não cobra taxa de performance." },
  { section: "4.1", text: "O fundo não tem garantia do Fundo Garantidor de Créditos (FGC)." },
  { section: "4.2", text: "Rentabilidade passada não é garantia de rentabilidade futura." },
  { section: "5.1", text: "O valor da cota é calculado todo dia útil." },
  { section: "6.1", text: "Mudanças neste regulamento são avisadas por e-mail com 30 (trinta) dias de antecedência." },
  { section: "6.2", text: "A versão vigente deste regulamento fica disponível na plataforma." },
  { section: "7.1", text: "O investidor acompanha a posição pelo extrato mensal." },
  { section: "7.2", text: `O resgate pode ser solicitado após ${redemptionDays} dias contados da data de aplicação.` },
  { section: "7.3", text: "O pagamento ocorre em até 5 dias úteis." },
];

export const documentTexts: DocumentText[] = [
  {
    id: "regulamento-v1",
    title: "Regulamento",
    documentTitle: "Regulamento do Fundo",
    version: "v1",
    status: "archived",
    validFrom: "2025-07-01",
    validUntil: "2026-02-28",
    clauses: regulationClauses("60 (sessenta)"),
  },
  {
    id: "regulamento-v2",
    title: "Regulamento",
    documentTitle: "Regulamento do Fundo",
    version: "v2",
    status: "current",
    validFrom: "2026-03-01",
    clauses: [
      ...regulationClauses("30 (trinta)"),
      { section: "7.4", text: "Aplicações feitas até 28/02/2026 seguem o prazo de resgate da versão 1 deste regulamento." },
    ],
  },
  {
    id: "faq-v1",
    title: "FAQ",
    documentTitle: "Perguntas frequentes",
    version: "v1",
    status: "current",
    validFrom: "2026-01-02",
    clauses: [
      { section: "1.1", text: "Abrir a conta na plataforma é gratuito." },
      { section: "1.2", text: "A conta é individual: só pode ter um titular." },
      { section: "2.1", text: "O atendimento por chat funciona de segunda a sexta, das 9h às 18h." },
      { section: "2.2", text: "Pedidos feitos fora desse horário são respondidos no dia útil seguinte." },
      { section: "3.1", text: "O dinheiro do resgate cai na sua conta da plataforma." },
      { section: "3.2", text: "Da conta da plataforma, a transferência para qualquer banco é feita por Pix, sem custo." },
    ],
  },
  {
    id: "taxas-v1",
    title: "Taxas",
    documentTitle: "Tabela de taxas",
    version: "v1",
    status: "current",
    validFrom: "2026-01-02",
    clauses: [
      { section: "1.1", text: "Não há taxa de abertura." },
      { section: "1.2", text: "Não há taxa de manutenção de conta." },
      { section: "2.1", text: "Tarifa por operação: US$ 10,00 (dez dólares)." },
      { section: "2.2", text: "A conversão usa o câmbio do dia da operação." },
      { section: "2.3", text: "Aplicação e resgate no fundo são operações." },
      { section: "3.1", text: "Transferência por Pix para outro banco: sem custo." },
    ],
  },
  {
    id: "kyc-v1",
    title: "KYC",
    documentTitle: "Política de verificação de identidade (KYC)",
    version: "v1",
    status: "current",
    validFrom: "2026-01-02",
    clauses: [
      { section: "1.1", text: "Para abrir a conta, o cliente envia a foto de um documento oficial com foto e o número do CPF." },
      { section: "1.2", text: "São aceitos RG, CNH e passaporte." },
      { section: "2.1", text: "O cliente envia uma selfie segurando o documento." },
      { section: "3.1", text: "A análise do cadastro leva até 2 dias úteis." },
      { section: "3.2", text: "Enquanto a análise não termina, não é possível aplicar nem resgatar." },
      { section: "4.1", text: "O cadastro é revisto a cada 24 meses." },
      { section: "4.2", text: "Mudança de endereço deve ser informada em até 30 dias." },
    ],
  },
];

/** As pastas da mesa: GET /documents, sem o texto. */
export const documents: DocumentSummary[] = documentTexts.map(({ id, title, version, status, validFrom, validUntil }) =>
  validUntil ? { id, title, version, status, validFrom, validUntil } : { id, title, version, status, validFrom },
);
