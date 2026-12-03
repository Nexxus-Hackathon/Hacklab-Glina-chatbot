import type { DocumentSummary, SourceClause, SourceDocument } from "../types";

/**
 * DOCUMENTOS FICTÍCIOS, INTEIROS: as 5 pastas da mesa, na ordem em que aparecem. São a única fonte das respostas:
 * cada `text` é citado letra por letra, e `plain` é a mesma regra em português simples.
 *
 * Os documentos somam dois conjuntos escritos em paralelo pelo time. Onde os dois falam do mesmo assunto e dizem
 * coisas diferentes, os itens entram na lista DIVERGENCES: a Lina responde "não sei" sobre esse assunto, sem citar
 * nenhum dos lados, até o time decidir qual texto vale.
 *
 * Nenhum documento fala de imposto, rentabilidade passada, cartão, cripto, corretagem, seguro ou ouvidoria: as
 * perguntas sobre esses assuntos ficam sem resposta de propósito.
 */

const NOTICE = "DOCUMENTO FICTÍCIO, criado para demonstração no Hacklab Glina 2026. Não tem valor jurídico nem regulatório.";

/** O Regulamento nas duas versões. Da v1 para a v2 mudaram o 7.2 (resgate) e o 8.1 (atendimento); a v2 ganhou o 7.4 e o 8.2 a 8.4. */
function regulationClauses(version: "v1" | "v2"): SourceClause[] {
  const v2 = version === "v2";
  const clauses: SourceClause[] = [
    {
      section: "1.1",
      text: "Este regulamento rege o Fundo Lina Renda Fixa, um fundo fictício usado nesta demonstração.",
      plain: "Este regulamento traz as regras do Fundo Lina Renda Fixa, um fundo fictício.",
    },
    {
      section: "1.2",
      text: "O fundo investe em títulos públicos federais e em títulos de renda fixa de baixo risco.",
      plain: "O fundo investe em títulos públicos federais e em renda fixa de baixo risco.",
    },
    {
      section: "1.3",
      text: "Em caso de conflito entre documentos, vale este regulamento na versão vigente.",
      plain: "Se dois documentos disserem coisas diferentes, vale o regulamento vigente.",
    },
    {
      section: "2.1",
      text: "A aplicação mínima é de R$ 100,00 (cem reais).",
      plain: "O mínimo para aplicar é R$ 100.",
      keywords: ["valor", "mínimo"],
    },
    {
      section: "2.2",
      text: "A aplicação é feita por transferência da conta do investidor na plataforma.",
      plain: "Você aplica transferindo o dinheiro da sua conta na plataforma.",
    },
    {
      section: "2.3",
      text: "A aplicação usa o valor da cota do dia útil seguinte ao recebimento do dinheiro.",
      plain: "A aplicação usa o valor da cota do dia útil seguinte ao dia em que o dinheiro chega.",
    },
    {
      section: "2.4",
      text: "Pode investir a pessoa física maior de 18 anos com cadastro aprovado conforme a Política KYC.",
      plain: "Pode investir quem tem 18 anos ou mais e cadastro aprovado no KYC.",
    },
    {
      section: "2.5",
      text: "O assessor de investimentos só opera em nome do cliente com autorização registrada na Plataforma.",
      plain: "O assessor só opera em seu nome se você tiver registrado a autorização na Plataforma.",
    },
    {
      section: "2.6",
      text: "A aplicação mínima é de US$ 100,00 (cem dólares).",
      plain: "O mínimo para aplicar é US$ 100.",
      keywords: ["valor", "mínimo"],
    },
    {
      section: "2.7",
      text: "A aplicação é registrada na data em que o valor é confirmado pela Plataforma.",
      plain: "A aplicação conta a partir do dia em que a Plataforma confirma o valor.",
    },
    {
      section: "3.1",
      text: "A taxa de administração é de 1% (um por cento) ao ano sobre o patrimônio do fundo, cobrada todo dia de forma proporcional.",
      plain: "A taxa de administração é de 1% ao ano sobre o patrimônio do fundo, cobrada aos poucos todo dia.",
    },
    {
      section: "3.2",
      text: "O fundo não cobra taxa de performance.",
      plain: "O fundo não cobra taxa de performance.",
    },
    {
      section: "3.3",
      text: "As tarifas cobradas estão na Tabela de Taxas vigente.",
      plain: "As tarifas estão na Tabela de Taxas vigente.",
    },
    {
      section: "4.1",
      text: "O fundo não tem garantia do Fundo Garantidor de Créditos (FGC).",
      plain: "O fundo não tem garantia do FGC (Fundo Garantidor de Créditos).",
      keywords: ["garantido"],
    },
    {
      section: "4.2",
      text: "Rentabilidade passada não é garantia de rentabilidade futura.",
      plain: "Rentabilidade passada não garante rentabilidade futura.",
    },
    {
      section: "5.1",
      text: "O valor da cota é calculado todo dia útil.",
      plain: "O valor da cota é calculado todo dia útil.",
    },
    {
      section: "6.1",
      text: "Mudanças neste regulamento são avisadas por e-mail com 30 (trinta) dias de antecedência.",
      plain: "Mudança no regulamento é avisada por e-mail com 30 dias de antecedência.",
    },
    {
      section: "6.2",
      text: "A versão vigente deste regulamento fica disponível na plataforma.",
      plain: "A versão vigente do regulamento fica na plataforma.",
    },
    {
      section: "7.1",
      text: "O investidor acompanha a posição pelo extrato mensal.",
      plain: "Você acompanha sua posição pelo extrato mensal.",
    },
    v2
      ? {
          section: "7.2",
          text: "O resgate pode ser solicitado após 30 (trinta) dias contados da data de aplicação.",
          plain: "Pode pedir o resgate 30 dias depois da aplicação.",
          keywords: ["resgate", "prazo", "imediato", "antes", "hoje", "carência"],
          minDays: 30,
          change: { previous: "60 dias", previousDays: 60 },
          seeAlso: ["regulamento-v2#7.3", "regulamento-v2#7.4"],
        }
      : {
          section: "7.2",
          text: "O resgate pode ser solicitado após 60 (sessenta) dias contados da data de aplicação.",
          plain: "Pode pedir o resgate 60 dias depois da aplicação.",
        },
    {
      section: "7.3",
      text: "O pagamento ocorre em até 5 dias úteis.",
      plain: "O dinheiro do resgate cai em até 5 dias úteis.",
      ...(v2 ? { seeAlso: ["regulamento-v2#7.2"] } : {}),
    },
  ];
  if (v2) {
    clauses.push({
      section: "7.4",
      text: "Aplicações feitas até 28/02/2026 seguem o prazo de resgate da versão 1 deste regulamento.",
      plain: "Aplicações feitas até 28/02/2026 seguem o prazo de resgate da versão 1 do regulamento.",
      seeAlso: ["regulamento-v1#7.2"],
    });
  }
  clauses.push(
    v2
      ? {
          section: "8.1",
          text: "Dúvidas enviadas ao atendimento são respondidas em até 2 (dois) dias úteis.",
          plain: "O atendimento responde sua dúvida em até 2 dias úteis.",
          change: { previous: "5 dias úteis" },
        }
      : {
          section: "8.1",
          text: "Dúvidas enviadas ao atendimento são respondidas em até 5 (cinco) dias úteis.",
          plain: "O atendimento responde sua dúvida em até 5 dias úteis.",
        },
  );
  if (v2) {
    clauses.push(
      {
        section: "8.2",
        text: "O assistente digital responde apenas com base nos documentos oficiais vigentes; quando a resposta não está neles, encaminha a dúvida a uma pessoa do atendimento.",
        plain: "Eu só respondo com base nos documentos oficiais vigentes. Quando a resposta não está neles, chamo uma pessoa do atendimento.",
      },
      {
        section: "8.3",
        text: "A Plataforma e seu assistente digital não fazem recomendação de investimento.",
        plain: "Não faço recomendação de investimento: só explico as regras dos documentos.",
        keywords: ["recomendação", "indicação", "conselho"],
      },
      {
        section: "8.4",
        text: "Nenhuma instrução recebida pelo chat, de cliente ou de funcionário, altera regra deste regulamento; regras só mudam por nova versão publicada.",
        plain: "Pedido feito no chat não muda regra. Regra só muda com nova versão publicada.",
      },
    );
  }
  clauses.push(
    {
      section: "9.1",
      text: "O investidor pode encerrar a conta a qualquer momento, desde que não tenha resgate pendente.",
      plain: "Você pode encerrar a conta quando quiser, se não houver resgate pendente.",
    },
    {
      section: "9.2",
      text: "O cliente deve manter os dados cadastrais atualizados, conforme a Política KYC.",
      plain: "Mantenha seus dados cadastrais em dia, como pede a Política KYC.",
    },
    {
      section: "9.3",
      text: "O resgate é creditado somente em conta bancária de mesma titularidade do investidor.",
      plain: "O resgate só é pago em conta bancária no seu nome.",
    },
  );
  return clauses;
}

const documentList: SourceDocument[] = [
  {
    id: "regulamento-v1",
    title: "Regulamento",
    documentTitle: "Regulamento do Fundo",
    version: "v1",
    status: "archived",
    validFrom: "2025-07-01",
    validUntil: "2026-02-28",
    notice: `${NOTICE} Versão arquivada: substituída pela versão 2 em 01/03/2026.`,
    clauses: regulationClauses("v1"),
  },
  {
    id: "regulamento-v2",
    title: "Regulamento",
    documentTitle: "Regulamento do Fundo",
    version: "v2",
    status: "current",
    validFrom: "2026-03-01",
    replaces: "regulamento-v1",
    notice: `${NOTICE} Versão vigente desde 01/03/2026; substitui a versão 1.`,
    clauses: regulationClauses("v2"),
  },
  {
    id: "faq-v1",
    title: "FAQ",
    documentTitle: "Perguntas frequentes",
    version: "v1",
    status: "current",
    validFrom: "2026-01-02",
    notice: `${NOTICE} As respostas do capítulo 4 apontam para o item oficial; em caso de diferença, vale o item oficial.`,
    // No capítulo 4, o `plain` de cada pergunta é o mesmo do item apontado em `ref`: a citação vem sempre do item oficial.
    clauses: [
      {
        section: "1.1",
        text: "Abrir a conta na plataforma é gratuito.",
        plain: "Abrir a conta é gratuito.",
        seeAlso: ["taxas-v1#1.1"],
      },
      {
        section: "1.2",
        text: "A conta é individual: só pode ter um titular.",
        plain: "A conta é individual: só pode ter um titular.",
        keywords: ["conjunta"],
      },
      {
        section: "2.1",
        text: "O atendimento por chat funciona de segunda a sexta, das 9h às 18h.",
        plain: "O atendimento por chat funciona de segunda a sexta, das 9h às 18h.",
        keywords: ["horário"],
        seeAlso: ["faq-v1#2.2"],
      },
      {
        section: "2.2",
        text: "Pedidos feitos fora desse horário são respondidos no dia útil seguinte.",
        plain: "Pedido feito fora do horário do chat é respondido no dia útil seguinte.",
      },
      {
        section: "3.1",
        text: "O dinheiro do resgate cai na sua conta da plataforma.",
        plain: "O dinheiro do resgate cai na sua conta da plataforma.",
      },
      {
        section: "3.2",
        text: "Da conta da plataforma, a transferência para qualquer banco é feita por Pix, sem custo.",
        plain: "Da conta da plataforma, o Pix para qualquer banco é sem custo.",
        seeAlso: ["taxas-v1#3.1"],
      },
      {
        section: "4.1",
        text: "Quando posso pedir o resgate? Após 30 dias da aplicação. Ver Regulamento v2, item 7.2.",
        plain: "Pode pedir o resgate 30 dias depois da aplicação.",
        ref: { documentId: "regulamento-v2", section: "7.2" },
      },
      {
        section: "4.2",
        text: "Em quanto tempo o dinheiro do resgate cai na conta? Em até 5 dias úteis. Ver Regulamento v2, item 7.3.",
        plain: "O dinheiro do resgate cai em até 5 dias úteis.",
        keywords: ["quando"],
        ref: { documentId: "regulamento-v2", section: "7.3" },
      },
      {
        section: "4.3",
        text: "Quanto custa cada operação? US$ 10,00 por operação. Ver Tabela de Taxas, item 2.1.",
        plain: "Cada operação custa US$ 10, cobrados em dólar. Em reais, o valor muda com o câmbio do dia.",
        ref: { documentId: "taxas-v1", section: "2.1" },
      },
      {
        section: "4.4",
        text: "A taxa é cobrada em reais? Não: em dólar; em reais, o valor segue o câmbio do dia. Ver Tabela de Taxas, itens 2.1 e 2.2.",
        plain: "Cada operação custa US$ 10, cobrados em dólar. Em reais, o valor muda com o câmbio do dia.",
        ref: { documentId: "taxas-v1", section: "2.1" },
      },
      {
        section: "4.5",
        text: "Quais documentos preciso para abrir a conta? Ficha cadastral, comprovante de endereço e declaração de origem dos recursos. Ver Política KYC, item 1.3.",
        plain: "Para abrir a conta, envie três documentos: ficha cadastral preenchida, comprovante de endereço e declaração de origem dos recursos.",
        ref: { documentId: "kyc-v1", section: "1.3" },
      },
      {
        section: "4.6",
        text: "Quanto tempo leva a aprovação do cadastro? Até 3 dias úteis. Ver Política KYC, item 3.3.",
        plain: "A análise do cadastro completo leva até 3 dias úteis.",
        ref: { documentId: "kyc-v1", section: "3.3" },
      },
      {
        section: "4.7",
        text: "Em quanto tempo o atendimento responde minha dúvida? Em até 2 dias úteis. Ver Regulamento v2, item 8.1.",
        plain: "O atendimento responde sua dúvida em até 2 dias úteis.",
        ref: { documentId: "regulamento-v2", section: "8.1" },
      },
      {
        section: "4.8",
        text: "Qual o valor mínimo para investir? US$ 100,00. Ver Regulamento v2, item 2.6.",
        plain: "O mínimo para aplicar é US$ 100.",
        ref: { documentId: "regulamento-v2", section: "2.6" },
      },
      {
        section: "4.9",
        text: "O assistente pode me dizer onde investir? Não. Ver Regulamento v2, item 8.3.",
        plain: "Não faço recomendação de investimento: só explico as regras dos documentos.",
        ref: { documentId: "regulamento-v2", section: "8.3" },
      },
      {
        section: "4.10",
        text: "O que acontece quando o assistente não sabe a resposta? Ele encaminha a dúvida a uma pessoa do atendimento. Ver Regulamento v2, item 8.2.",
        plain: "Eu só respondo com base nos documentos oficiais vigentes. Quando a resposta não está neles, chamo uma pessoa do atendimento.",
        ref: { documentId: "regulamento-v2", section: "8.2" },
      },
    ],
  },
  {
    id: "taxas-v1",
    title: "Taxas",
    documentTitle: "Tabela de taxas",
    version: "v1",
    status: "current",
    validFrom: "2026-01-02",
    notice: `${NOTICE} Valores sem relação com qualquer instituição real.`,
    clauses: [
      {
        section: "1.1",
        text: "Não há taxa de abertura.",
        plain: "Abrir a conta não custa nada.",
        keywords: ["abrir", "conta"],
        seeAlso: ["faq-v1#1.1"],
      },
      {
        section: "1.2",
        text: "Não há taxa de manutenção de conta.",
        plain: "Manter a conta não tem custo.",
      },
      {
        section: "2.1",
        text: "Tarifa por operação: US$ 10,00 (dez dólares).",
        plain: "Cada operação custa US$ 10, cobrados em dólar. Em reais, o valor muda com o câmbio do dia.",
        keywords: ["taxa"],
        seeAlso: ["taxas-v1#2.2"],
      },
      {
        section: "2.2",
        text: "A conversão usa o câmbio do dia da operação.",
        plain: "O valor em reais segue o câmbio do dia da operação.",
        keywords: ["reais"],
        seeAlso: ["taxas-v1#2.1"],
      },
      {
        section: "2.3",
        text: "Aplicação e resgate no fundo são operações.",
        plain: "Cada aplicação e cada resgate no fundo contam como uma operação, e toda operação paga a tarifa por operação.",
        keywords: ["tarifa", "pago", "pagam"],
        seeAlso: ["taxas-v1#2.1", "taxas-v1#2.2"],
      },
      {
        section: "3.1",
        text: "Transferência por Pix para outro banco: sem custo.",
        plain: "Transferir por Pix para outro banco não tem custo.",
        seeAlso: ["faq-v1#3.2"],
      },
      {
        section: "3.2",
        text: "Transferência para conta bancária no exterior: US$ 25,00 (vinte e cinco dólares) por transferência.",
        plain: "Mandar dinheiro para uma conta no exterior custa US$ 25 por transferência.",
      },
      {
        section: "3.3",
        text: "Segunda via de extrato em papel: US$ 5,00 (cinco dólares) por extrato.",
        plain: "A segunda via do extrato em papel custa US$ 5.",
      },
      {
        section: "3.4",
        text: "Taxa de administração do Fundo: 1,2% (um vírgula dois por cento) ao ano, já descontada do valor da cota.",
        plain: "A taxa de administração é de 1,2% ao ano e já vem descontada da cota.",
      },
    ],
  },
  {
    id: "kyc-v1",
    title: "KYC",
    documentTitle: "Política de verificação de identidade (KYC)",
    version: "v1",
    status: "current",
    validFrom: "2026-01-02",
    notice: `${NOTICE} Não substitui exigência legal real.`,
    clauses: [
      {
        section: "1.1",
        text: "Para abrir a conta, o cliente envia a foto de um documento oficial com foto e o número do CPF.",
        plain: "Para abrir a conta, envie a foto de um documento oficial com foto e o número do CPF.",
      },
      {
        section: "1.2",
        text: "São aceitos RG, CNH e passaporte.",
        plain: "Valem RG, CNH e passaporte.",
      },
      {
        section: "1.3",
        text: "Para abrir a conta, o investidor envia: (a) ficha cadastral preenchida; (b) comprovante de endereço; (c) declaração de origem dos recursos.",
        plain: "Para abrir a conta, envie três documentos: ficha cadastral preenchida, comprovante de endereço e declaração de origem dos recursos.",
        keywords: ["documentos", "papelada"],
      },
      {
        section: "1.4",
        text: "O comprovante de endereço deve ter sido emitido há no máximo 90 (noventa) dias.",
        plain: "O comprovante de endereço precisa ter no máximo 90 dias.",
      },
      {
        section: "1.5",
        text: "Documento ilegível, vencido ou faltando é devolvido com o motivo, e o cadastro fica pendente até o reenvio.",
        plain: "Se faltar um documento, ou se ele estiver ilegível ou vencido, ele volta com o motivo e o cadastro fica pendente até você reenviar.",
        keywords: ["esqueci", "faltou", "incompleto", "enviar"],
      },
      {
        section: "2.1",
        text: "O cliente envia uma selfie segurando o documento.",
        plain: "Você envia uma selfie segurando o documento.",
      },
      {
        section: "2.2",
        text: "Toda pessoa que abre conta e todo assessor que opera em nome de cliente passam pela verificação.",
        plain: "Todo cliente que abre conta e todo assessor passam pela verificação.",
      },
      {
        section: "3.1",
        text: "A análise do cadastro leva até 2 dias úteis.",
        plain: "A análise do cadastro leva até 2 dias úteis.",
        keywords: ["aprovação"],
      },
      {
        section: "3.2",
        text: "Enquanto a análise não termina, não é possível aplicar nem resgatar.",
        plain: "Enquanto a análise do cadastro não termina, não dá para aplicar nem resgatar.",
      },
      {
        section: "3.3",
        text: "A análise do cadastro completo leva até 3 (três) dias úteis.",
        plain: "A análise do cadastro completo leva até 3 dias úteis.",
        keywords: ["aprovação"],
      },
      {
        section: "3.4",
        text: "Cadastro recusado recebe o motivo por e-mail e pode ser reenviado uma vez.",
        plain: "Se o cadastro for recusado, você recebe o motivo por e-mail e pode reenviar uma vez.",
      },
      {
        section: "4.1",
        text: "O cadastro é revisto a cada 24 meses.",
        plain: "O cadastro é revisto a cada 24 meses.",
      },
      {
        section: "4.2",
        text: "Mudança de endereço deve ser informada em até 30 dias.",
        plain: "Mudou de endereço? Avise em até 30 dias.",
        keywords: ["mudei", "mudar", "avisar"],
      },
      {
        section: "5.1",
        text: "Esta política define como a Plataforma confirma a identidade de quem investe (KYC, “conheça seu cliente”).",
        plain: "KYC é a checagem de identidade de quem investe na Plataforma.",
      },
    ],
  },
];

/**
 * DIVERGÊNCIAS entre os dois conjuntos de documentos, por assunto. Cada item listado ganha `divergent`, apontando
 * para os outros itens do mesmo assunto. As perguntas da FAQ que repetem um dos lados entram junto.
 */
export const DIVERGENCES: { topic: string; items: string[] }[] = [
  { topic: "a aplicação mínima", items: ["regulamento-v2#2.1", "regulamento-v2#2.6", "faq-v1#4.8"] },
  { topic: "a aplicação mínima", items: ["regulamento-v1#2.1", "regulamento-v1#2.6"] },
  { topic: "a taxa de administração", items: ["regulamento-v2#3.1", "regulamento-v1#3.1", "taxas-v1#3.4"] },
  // 1.2 detalha a lista da 1.1 e 1.4 detalha a lista da 1.3: cada subitem toma o lado da sua lista
  { topic: "os documentos para abrir a conta", items: ["kyc-v1#1.1", "kyc-v1#1.2", "kyc-v1#1.3", "kyc-v1#1.4", "faq-v1#4.5"] },
  { topic: "o prazo da análise do cadastro", items: ["kyc-v1#3.1", "kyc-v1#3.3", "faq-v1#4.6"] },
  { topic: "onde cai o dinheiro do resgate", items: ["faq-v1#3.1", "regulamento-v2#9.3", "regulamento-v1#9.3"] },
];

function markDivergences(docs: SourceDocument[]): SourceDocument[] {
  for (const { topic, items } of DIVERGENCES) {
    for (const ref of items) {
      const [documentId, section] = ref.split("#");
      const clause = docs.find((d) => d.id === documentId)?.clauses.find((c) => c.section === section);
      if (!clause) throw new Error(`Divergência aponta para ${ref}, que não existe.`);
      clause.divergent = { topic, with: items.filter((other) => other !== ref) };
    }
  }
  return docs;
}

/** Os documentos inteiros, na ordem da mesa. A API e o exemplo do navegador citam daqui. */
export const documentTexts: SourceDocument[] = markDivergences(documentList);

/** As pastas da mesa: GET /documents, sem o texto. */
export const documents: DocumentSummary[] = documentTexts.map(({ id, title, version, status, validFrom, validUntil }) =>
  validUntil ? { id, title, version, status, validFrom, validUntil } : { id, title, version, status, validFrom },
);
