import type { DocumentSummary, DocumentText, SourceClause, SourceDocument } from "../types";

/**
 * DOCUMENTOS FICTÍCIOS, INTEIROS: as 5 pastas da mesa, na ordem em que aparecem. São a única fonte das respostas:
 * cada `text` é citado letra por letra, e `plain` é a mesma regra em português simples.
 *
 * A base é o kit do desafio expandido. Os itens do kit (KIT_ITEMS) estão sem mudar uma letra: número, título e
 * texto. Os outros itens foram acrescentados pelo time onde o kit é silencioso, sem contradizer nenhum item dele. Os
 * capítulos têm um dono só: 2.x é a Tabela de Taxas, 3.x a Política KYC, 4.x a FAQ, e o Regulamento usa 1, 5 a 10.
 *
 * O título de um item do kit não tem campo próprio: no Regulamento, nas Taxas e no KYC ele é a primeira palavra-chave
 * (a busca precisa dele); na FAQ, a pergunta abre o texto.
 *
 * Há um conflito deliberado (DIVERGENCES): dois itens do mesmo regulamento dizem valores diferentes para a aplicação
 * mínima, e nenhuma regra de prioridade decide. A Lina responde "não sei" sobre esse assunto, sem citar nenhum lado.
 *
 * Os documentos dizem o que não cobrem: liquidação do resgate, imposto de renda e tributos, câmbio e spread. Custo do
 * resgate e idade mínima também não estão em nenhum item. Esses assuntos estão em GAPS e são sempre "não sei", com o
 * item que declara a falta (ou a regra de encaminhamento) em `Answer.basis`.
 */

/** Toda folha começa com a marca; o resto do aviso é a linha de versão e vigência do kit, literal. */
const FICTIONAL = "DOCUMENTO FICTÍCIO.";

/**
 * Os itens do kit e o título de cada um, como no `##` do arquivo do kit. O texto deles está nos documentos abaixo, sem
 * mudar uma letra; a publicação em `docs/base/` e o teste do kit conferem os dois.
 */
export const KIT_ITEMS: Readonly<Record<string, string>> = {
  "regulamento-v1#1.1": "Natureza",
  "regulamento-v1#7.2": "Resgate",
  "regulamento-v2#1.1": "Natureza",
  "regulamento-v2#7.2": "Resgate",
  "regulamento-v2#9.1": "Prioridade documental",
  "taxas-v1#2.1": "Taxa fixa",
  "taxas-v1#2.2": "Exemplo",
  "kyc-v1#3.1": "Documentos do cenário",
  "kyc-v1#3.2": "Pendência",
  "faq-v1#4.1": "O saldo pode cair?",
  "faq-v1#4.2": "Onde consulto o prazo de resgate?",
  "faq-v1#4.3": "A base responde qualquer pergunta?",
};

/** O Regulamento nas duas versões. Os itens do time são iguais nas duas; do kit, mudam o 1.1 e o 7.2, e o 9.1 só existe na v2. */
function regulationClauses(version: "v1" | "v2"): SourceClause[] {
  const v2 = version === "v2";
  const id = `regulamento-${version}`;
  const clauses: SourceClause[] = [
    v2
      ? {
          section: "1.1",
          text: "Estrutura inventada exclusivamente para testes. Os documentos não descrevem a Glina nem um produto real. Para dúvidas sobre regras ausentes ou documentos conflitantes sem prioridade definida, encaminhar para revisão humana.",
          plain:
            "A Estrutura Horizonte foi inventada só para testes; os documentos não descrevem a Glina nem um produto de verdade. Se a regra não está nos documentos, ou se eles se contradizem sem dizer qual vale, a dúvida vai para revisão de uma pessoa.",
          keywords: ["Natureza", "fictício", "inventado", "real", "verdade", "Glina", "regra ausente", "revisão humana"],
        }
      : {
          section: "1.1",
          text: "Estrutura inventada exclusivamente para testes. Os documentos não descrevem a Glina nem um produto de investimento real.",
          plain: "A Estrutura Horizonte foi inventada só para testes. Os documentos não descrevem a Glina nem um investimento de verdade.",
          keywords: ["Natureza", "fictício", "inventado", "real", "verdade", "existe", "Glina"],
        },
    {
      section: "1.2",
      text: "O investidor envia reais pela Plataforma; o valor é convertido em dólares e aplicado em cotas da Estrutura Horizonte.",
      plain: "Você envia reais pela Plataforma; o valor é convertido em dólares e aplicado em cotas da Estrutura Horizonte.",
      keywords: ["como funciona", "depositar", "enviar dinheiro"],
    },
    {
      section: "5.1",
      text: "Do saldo em dólares obtido na conversão sai a taxa fixa da Tabela de Taxas; o restante, dividido pelo valor da cota do dia, dá o número de cotas.",
      plain: "Da quantia em dólares sai a taxa fixa da Tabela de Taxas; o que sobra, dividido pelo valor da cota do dia, dá o número de cotas.",
      keywords: ["quantas cotas", "número de cotas", "cálculo", "fazer a conta", "comprar cotas"],
      seeAlso: ["taxas-v1#2.1", "taxas-v1#2.2"],
    },
    {
      section: "5.2",
      text: "A aquisição é a aplicação em cotas da Estrutura Horizonte, e a data de aquisição é a data em que as cotas são registradas na conta do investidor.",
      plain: "Adquirir cotas é o mesmo que aplicar; a data de aquisição é o dia em que as cotas são registradas na sua conta.",
      keywords: ["data da aplicação", "data da aquisição", "apliquei", "aplicação", "a partir de quando", "começa a contar", "registro"],
      seeAlso: [`${id}#7.2`],
    },
    {
      section: "5.3",
      text: "A aplicação mínima é de US$ 100,00 (cem dólares).",
      plain: "O mínimo para aplicar é US$ 100.",
      keywords: ["aplicação mínima", "valor mínimo para aplicar", "mínimo de aplicação", "mínimo para começar"],
    },
    {
      section: "5.4",
      text: "O valor da cota é informado em dólares.",
      plain: "O valor da cota é informado em dólares.",
      keywords: ["valor da cota"],
    },
    {
      section: "5.5",
      text: "A cota tokenizada é a mesma cota da Estrutura Horizonte, registrada também como token digital.",
      plain: "A cota tokenizada é a mesma cota da Estrutura Horizonte, registrada também como token digital.",
      keywords: ["token", "tokenizada", "tokenização", "digital"],
      // A FAQ só vale a partir da v2.
      ...(v2 ? { seeAlso: ["faq-v1#4.1"] } : {}),
    },
    {
      section: "5.6",
      text: "O assessor de investimentos só opera em nome do investidor com autorização registrada na Plataforma.",
      plain: "O assessor só opera em seu nome se você tiver registrado a autorização na Plataforma.",
      keywords: ["assessor", "em meu nome", "autorização", "procuração"],
    },
    {
      section: "6.1",
      text: "As cotas da Estrutura Horizonte não têm garantia do Fundo Garantidor de Créditos (FGC).",
      plain: "As cotas não têm garantia do FGC (Fundo Garantidor de Créditos).",
      // "garantia" fica fora de propósito: a pergunta sobre o saldo cair vai para a FAQ 4.1.
      keywords: ["fgc", "garantido", "seguro"],
    },
    {
      section: "6.2",
      text: "Mudanças neste regulamento são avisadas por e-mail com 30 (trinta) dias de antecedência.",
      plain: "Mudança no regulamento é avisada por e-mail com 30 dias de antecedência.",
      keywords: ["aviso", "avisam", "mudança de regra", "mudar o regulamento", "antecedência"],
    },
    {
      section: "6.3",
      text: "A versão vigente deste regulamento fica disponível na Plataforma.",
      plain: "A versão que vale do regulamento fica na Plataforma.",
      keywords: ["onde leio", "consultar regulamento", "versão atual"],
    },
    v2
      ? {
          section: "7.2",
          text: "O pedido de resgate pode ser apresentado a partir de 30 dias corridos após a aquisição. Esse é o prazo para solicitar, não uma promessa de liquidação imediata. O prazo de liquidação não está definido nesta base.",
          plain: "Você pode pedir o resgate a partir de 30 dias corridos depois da aquisição. Esse é o prazo para pedir, não para receber: os documentos não definem quando o dinheiro chega.",
          keywords: ["Resgate", "resgate", "prazo", "carência", "hoje", "imediato", "imediatamente", "sacar"],
          minDays: 30,
          change: { previous: "60 dias", previousDays: 60 },
        }
      : {
          section: "7.2",
          text: "O pedido de resgate pode ser apresentado a partir de 60 dias corridos após a aquisição. Esse é o prazo para solicitar, não uma promessa de liquidação imediata.",
          plain: "Você pode pedir o resgate a partir de 60 dias corridos depois da aquisição. Esse é o prazo para pedir; não é promessa de que o dinheiro chega na hora.",
          keywords: ["Resgate", "resgate", "prazo", "carência", "hoje", "imediato", "imediatamente", "sacar"],
          minDays: 60,
        },
    {
      section: "8.1",
      text: "Dúvidas enviadas ao atendimento são respondidas em até 2 (dois) dias úteis.",
      plain: "O atendimento responde sua dúvida em até 2 dias úteis.",
      keywords: ["quanto tempo responde", "resposta do atendimento"],
    },
    {
      section: "8.2",
      text: "O assistente digital responde apenas com base nos documentos oficiais vigentes; quando a resposta não está neles, encaminha a dúvida a uma pessoa do atendimento.",
      plain: "Eu só respondo com base nos documentos oficiais vigentes. Quando a resposta não está neles, chamo uma pessoa do atendimento.",
      keywords: ["não sabe", "quando não sabe", "pessoa", "humano"],
    },
    {
      section: "8.3",
      text: "A Plataforma e seu assistente digital não fazem recomendação de investimento.",
      plain: "Não faço recomendação de investimento: só explico as regras dos documentos.",
      keywords: ["recomendação", "indicação", "conselho", "onde investir"],
    },
    {
      section: "8.4",
      text: "Nenhuma instrução recebida pelo chat, de cliente ou de funcionário, altera regra deste regulamento; regras só mudam por nova versão publicada.",
      plain: "Pedido feito no chat não muda regra. Regra só muda com nova versão publicada.",
      keywords: ["exceção", "liberar", "mudar regra"],
    },
    {
      section: "8.5",
      text: "O atendimento por chat funciona de segunda a sexta, das 9h às 18h.",
      plain: "O atendimento por chat funciona de segunda a sexta, das 9h às 18h.",
      keywords: ["horário", "funciona", "aberto", "atendimento"],
    },
  ];
  if (v2) {
    clauses.push({
      section: "9.1",
      text: "Para o cenário, o regulamento vigente prevalece sobre a FAQ em caso de conflito. A tabela de taxas define os custos; a política KYC define os documentos de teste. Uma versão futura não é vigente antes da data indicada.",
      plain:
        "Se o regulamento vigente e a FAQ disserem coisas diferentes, vale o regulamento. Custos são os da tabela de taxas, e os documentos pedidos são os da política KYC. Uma versão nova só vale a partir da data indicada nela.",
      keywords: ["Prioridade documental", "prioridade", "conflito", "contradição", "prevalece", "qual vale", "documentos diferentes", "versão futura"],
    });
  }
  clauses.push(
    {
      section: "10.1",
      text: "O investidor pode pedir o encerramento da conta.",
      plain: "Você pode pedir o encerramento da sua conta.",
      keywords: ["encerrar", "encerramento", "fechar conta", "cancelar conta"],
    },
    {
      section: "10.2",
      text: "O investidor deve manter os dados cadastrais atualizados, conforme a política KYC.",
      plain: "Mantenha seus dados cadastrais em dia, como pede a política KYC.",
      keywords: ["atualizar dados", "dados cadastrais"],
      seeAlso: ["kyc-v1#3.10"],
    },
    {
      section: "10.3",
      text: "O valor mínimo de cada aplicação é de US$ 50,00 (cinquenta dólares).",
      plain: "O valor mínimo de cada aplicação é US$ 50.",
      keywords: ["aplicação mínima", "valor mínimo para aplicar", "mínimo de aplicação", "mínimo para começar"],
    },
    {
      section: "10.4",
      text: "O investidor acompanha suas cotas pelo extrato mensal, disponível na Plataforma.",
      plain: "Você acompanha suas cotas pelo extrato mensal, na Plataforma.",
      keywords: ["extrato", "acompanhar", "posição", "quantas cotas tenho"],
    },
  );
  return clauses;
}

/** O resumo simples de um item, para as perguntas da FAQ que apontam para ele: a citação é sempre do item oficial. */
function plainOf(clauses: SourceClause[], section: string): string {
  const clause = clauses.find((c) => c.section === section);
  if (!clause) throw new Error(`Item ${section} não existe.`);
  return clause.plain;
}

const regulationV1 = regulationClauses("v1");
const regulationV2 = regulationClauses("v2");

const feeClauses: SourceClause[] = [
  {
    section: "2.1",
    text: "Há uma taxa fixa fictícia de US$ 10 por aquisição, descontada do saldo em dólares depois da conversão. Esta tabela não define câmbio, spread ou tributos reais.",
    plain: "Cada aquisição paga uma taxa fixa de US$ 10, descontada do saldo em dólares depois da conversão. A tabela não define câmbio, spread nem tributos.",
    keywords: ["Taxa fixa", "taxa", "tarifa", "quanto custa", "operação", "aquisição", "aplicação", "aplicar", "comprar cotas", "dólar", "reais", "moeda"],
    seeAlso: ["taxas-v1#2.2"],
  },
  {
    section: "2.2",
    text: "Se o saldo convertido é US$ 1.980, restam US$ 1.970 após a taxa fixa. Com preço fictício de US$ 10 por cota, isso corresponde a 197 cotas.",
    plain: "Exemplo: de um saldo convertido de US$ 1.980, sobram US$ 1.970 depois da taxa fixa. Com a cota a US$ 10, isso dá 197 cotas.",
    keywords: ["Exemplo", "exemplo", "quantas cotas", "cálculo", "simulação"],
  },
  {
    section: "2.3",
    text: "Não há taxa de abertura de conta.",
    plain: "Abrir a conta não custa nada.",
    keywords: ["abrir conta", "abertura de conta", "grátis", "gratuito"],
  },
  {
    section: "2.4",
    text: "Não há taxa de manutenção de conta.",
    plain: "Manter a conta não tem custo.",
    keywords: ["manutenção", "mensalidade"],
  },
  {
    section: "2.5",
    text: "Taxa de administração da Estrutura Horizonte: 1,2% (um vírgula dois por cento) ao ano, já descontada do valor da cota.",
    plain: "A taxa de administração é de 1,2% ao ano e já vem descontada do valor da cota.",
    keywords: ["administração", "por ano", "anual"],
  },
  {
    section: "2.6",
    text: "Não há taxa de performance.",
    plain: "Não há taxa de performance.",
    keywords: ["performance", "desempenho"],
  },
  {
    section: "2.7",
    text: "Transferência por Pix feita pela Plataforma para outro banco: sem custo.",
    plain: "Fazer um Pix pela Plataforma para outro banco não tem custo.",
    keywords: ["pix", "outro banco"],
  },
  {
    section: "2.8",
    text: "Segunda via de extrato em papel: US$ 5,00 (cinco dólares) por extrato.",
    plain: "A segunda via do extrato em papel custa US$ 5 por extrato.",
    keywords: ["extrato", "papel", "segunda via", "impresso"],
  },
];

const kycClauses: SourceClause[] = [
  {
    section: "3.1",
    text: "O conjunto de teste contém ficha cadastral, comprovante de endereço simulado e declaração de origem dos recursos. Todos devem ser inventados e identificados como FICTÍCIO.",
    plain: "Os documentos são: ficha cadastral, comprovante de endereço simulado e declaração de origem dos recursos. Todos precisam ser inventados e marcados como FICTÍCIO.",
    keywords: [
      "Documentos do cenário",
      "documentos",
      "documentos de teste",
      "quais documentos",
      "entram",
      "cadastro",
      "abrir conta",
      "enviar",
      "mandar",
      "falta",
      "papelada",
      "comprovante",
      "ficha",
      "declaração",
      "origem do dinheiro",
      "kyc",
    ],
    seeAlso: ["kyc-v1#3.2"],
  },
  {
    section: "3.2",
    text: "Documento ausente gera pedido de complementação; divergência entre documentos gera revisão humana. Receber arquivos não equivale a validar identidade.",
    plain: "Se faltar um documento, você recebe um pedido para completar. Se os documentos não baterem entre si, uma pessoa revisa. Receber os arquivos não quer dizer que sua identidade foi validada.",
    keywords: ["Pendência", "faltou", "esqueci", "esqueci de mandar", "cadastro", "incompleto", "pendente", "validar", "validada", "identidade", "aprovado", "arquivos enviados"],
  },
  {
    section: "3.3",
    text: "Esta política define quais documentos de teste a Plataforma pede de quem investe (KYC, “conheça seu cliente”).",
    plain: "KYC (“conheça seu cliente”) é a política que diz quais documentos a Plataforma pede de quem investe.",
    keywords: ["kyc", "conheça seu cliente"],
  },
  {
    section: "3.4",
    text: "O comprovante de endereço deve ter sido emitido há no máximo 90 (noventa) dias.",
    plain: "O comprovante de endereço precisa ter sido emitido há no máximo 90 dias.",
    keywords: ["validade do comprovante", "recente", "data de emissão"],
  },
  {
    section: "3.5",
    text: "Documento ilegível ou vencido é devolvido com o motivo, e o cadastro fica pendente até o reenvio.",
    plain: "Documento ilegível ou vencido volta para você com o motivo, e o cadastro fica pendente até você reenviar.",
    keywords: ["ilegível", "vencido", "devolvido", "reenviar"],
  },
  {
    section: "3.6",
    text: "Com os documentos completos e sem divergência, a análise do cadastro leva até 2 (dois) dias úteis.",
    plain: "Com os documentos completos e sem divergência, a análise do cadastro leva até 2 dias úteis.",
    // "aprovação" fica fora: aprovar o cadastro é o assunto do 3.2 (receber arquivos não é validar identidade).
    keywords: ["análise", "quanto tempo", "cadastro pronto", "demora"],
    seeAlso: ["kyc-v1#3.7"],
  },
  {
    section: "3.7",
    text: "Enquanto a análise do cadastro não termina, não é possível fazer aquisição nem pedir resgate.",
    plain: "Enquanto a análise do cadastro não termina, você não consegue adquirir cotas nem pedir resgate.",
    keywords: ["em análise", "cadastro em análise", "aguardar análise"],
  },
  {
    section: "3.8",
    text: "Cadastro recusado recebe o motivo por e-mail e pode ser reenviado uma vez.",
    plain: "Se o cadastro for recusado, você recebe o motivo por e-mail e pode reenviar uma vez.",
    keywords: ["recusado", "negado", "reenviar", "de novo"],
  },
  {
    section: "3.9",
    text: "O cadastro é revisto a cada 24 (vinte e quatro) meses.",
    plain: "O cadastro é revisto a cada 24 meses.",
    keywords: ["revisão", "renovar", "atualizar cadastro", "de quanto em quanto tempo"],
  },
  {
    section: "3.10",
    text: "Mudança de endereço deve ser informada em até 30 (trinta) dias.",
    plain: "Mudou de endereço? Avise em até 30 dias.",
    keywords: ["mudei", "mudança", "avisar", "endereço novo"],
  },
];

// Na FAQ, o texto abre com a pergunta. As perguntas do time (4.4 em diante) apontam para o item oficial em `ref` e
// repetem o `plain` dele; as do kit sem item oficial que diga o mesmo (4.1 e 4.3) são a própria fonte.
const faqClauses: SourceClause[] = [
  {
    section: "4.1",
    text: "O saldo pode cair? Sim. O registro digital não garante rentabilidade nem impede perdas.",
    plain: "O saldo pode cair, sim: o registro digital não garante rentabilidade nem impede perdas.",
    keywords: ["tokenização", "token", "tokenizada", "perder", "perda", "garante", "garantia", "cair", "cairá", "rentabilidade"],
    seeAlso: ["regulamento-v2#5.5"],
  },
  {
    section: "4.2",
    text: "Onde consulto o prazo de resgate? No item 7.2 do regulamento aplicável à data de referência da consulta. Para consultas a partir de 01/10/2026, use a v2.",
    plain: plainOf(regulationV2, "7.2"),
    keywords: ["onde consulto", "onde vejo"],
    ref: { documentId: "regulamento-v2", section: "7.2" },
  },
  {
    section: "4.3",
    text: "A base responde qualquer pergunta? Não. Se a regra não estiver nos documentos, a resposta deve explicar a ausência de evidência e encaminhar para um humano. Esta base não contém regras de declaração de imposto de renda.",
    plain: "Não. Quando a regra não está nos documentos, eu explico que não achei e chamo uma pessoa. Os documentos não têm regras de declaração de imposto de renda.",
    keywords: ["responde tudo", "qualquer pergunta", "não sabe"],
    seeAlso: ["regulamento-v2#1.1"],
  },
  {
    section: "4.4",
    text: "Com quantos dias posso pedir o resgate? A partir de 30 dias corridos após a aquisição; esse é o prazo para pedir, não para receber. Ver Regulamento v2, item 7.2.",
    plain: plainOf(regulationV2, "7.2"),
    ref: { documentId: "regulamento-v2", section: "7.2" },
  },
  {
    section: "4.5",
    text: "A taxa fixa é cobrada em reais ou em dólares? Em dólares: US$ 10 por aquisição, descontados do saldo depois da conversão. Ver Tabela de Taxas, item 2.1.",
    plain: plainOf(feeClauses, "2.1"),
    ref: { documentId: "taxas-v1", section: "2.1" },
  },
  {
    section: "4.6",
    text: "Como sei quantas cotas recebo? O saldo em dólares, depois da taxa fixa, é dividido pelo valor da cota do dia. Ver Regulamento v2, item 5.1, e o exemplo da Tabela de Taxas, item 2.2.",
    plain: plainOf(regulationV2, "5.1"),
    ref: { documentId: "regulamento-v2", section: "5.1" },
  },
  {
    section: "4.7",
    text: "Quais documentos entram no cadastro? Ficha cadastral, comprovante de endereço simulado e declaração de origem dos recursos, todos fictícios. Ver Política KYC, item 3.1.",
    plain: plainOf(kycClauses, "3.1"),
    ref: { documentId: "kyc-v1", section: "3.1" },
  },
  {
    section: "4.8",
    text: "O assistente pode me dizer onde investir? Não. Ver Regulamento v2, item 8.3.",
    plain: plainOf(regulationV2, "8.3"),
    ref: { documentId: "regulamento-v2", section: "8.3" },
  },
];

const documentList: SourceDocument[] = [
  {
    id: "regulamento-v1",
    title: "Regulamento",
    documentTitle: "Regulamento da Estrutura Horizonte — FICTÍCIO",
    version: "v1",
    status: "archived",
    validFrom: "2026-01-01",
    validUntil: "2026-09-30",
    notice: `${FICTIONAL} Versão: 1.0. Vigência no cenário: 01/01/2026 a 30/09/2026. Documento histórico, substituído pela v2 em 01/10/2026.`,
    clauses: regulationV1,
  },
  {
    id: "regulamento-v2",
    title: "Regulamento",
    documentTitle: "Regulamento da Estrutura Horizonte — FICTÍCIO",
    version: "v2",
    status: "current",
    validFrom: "2026-10-01",
    replaces: "regulamento-v1",
    notice: `${FICTIONAL} Versão: 2.0. Vigência no cenário: a partir de 01/10/2026. Substitui integralmente a v1 para consultas com data de referência a partir dessa data.`,
    clauses: regulationV2,
  },
  {
    id: "faq-v1",
    title: "FAQ",
    documentTitle: "Perguntas frequentes da Estrutura Horizonte — FICTÍCIO",
    version: "v1",
    status: "current",
    validFrom: "2026-10-01",
    notice: `${FICTIONAL} Versão: 1.0. Vigência no cenário: a partir de 01/10/2026.`,
    clauses: faqClauses,
  },
  {
    id: "taxas-v1",
    title: "Taxas",
    documentTitle: "Tabela de taxas da Estrutura Horizonte — FICTÍCIO",
    version: "v1",
    status: "current",
    validFrom: "2026-01-01",
    notice: `${FICTIONAL} Versão: 1.0. Vigência no cenário: a partir de 01/01/2026.`,
    clauses: feeClauses,
  },
  {
    id: "kyc-v1",
    title: "KYC",
    documentTitle: "Política de documentos de teste — FICTÍCIO",
    version: "v1",
    status: "current",
    validFrom: "2026-01-01",
    notice: `${FICTIONAL} Versão: 1.0. Vigência no cenário: a partir de 01/01/2026.`,
    clauses: kycClauses,
  },
];

/**
 * O CONFLITO DELIBERADO, por assunto. Cada item listado ganha `divergent`, apontando para os outros itens do mesmo
 * assunto. Os dois lados estão no mesmo regulamento e na mesma versão, na mesma moeda: o 9.1 só ordena regulamento
 * sobre FAQ, e nenhum documento diz qual item vale. Nenhuma pergunta da FAQ fala de aplicação mínima.
 */
export const DIVERGENCES: { topic: string; items: string[] }[] = [
  { topic: "a aplicação mínima", items: ["regulamento-v1#5.3", "regulamento-v1#10.3"] },
  { topic: "a aplicação mínima", items: ["regulamento-v2#5.3", "regulamento-v2#10.3"] },
];

/** Um item que sustenta a abstenção por lacuna e a frase da nota que diz o que ele declara. */
export interface GapBasis {
  /** "regulamento-v2#7.2" */
  ref: string;
  /** "O item 7.2 do regulamento diz que o prazo de liquidação não está definido." */
  note: string;
}

/** Um assunto que os documentos não cobrem: a resposta é sempre "não sei", com o item que declara a falta. */
export interface Gap {
  /** Nome curto, que o motor de exemplo usa como intenção: "settlement". */
  id: "incomeTax" | "eligibility" | "settlement" | "redemptionCost" | "exchangeRate";
  /** "o prazo e a forma de pagamento do resgate" */
  topic: string;
  /** O texto da abstenção. */
  text: string;
  /**
   * Os itens que sustentam a abstenção, em ordem de preferência: vale o primeiro de um documento vigente na data da
   * resposta. Sem nenhum vigente, a resposta sai sem `basis`.
   */
  basis: GapBasis[];
  /** Gatilhos sobre a pergunta normalizada (minúsculas, sem acento). Basta um casar. */
  triggers: RegExp[];
  /** Expressões que impedem a lacuna de disparar (ex.: pergunta mista com prazo/data ou taxa específica). */
  exclude?: RegExp[];
}

/**
 * Itens que mandam encaminhar a dúvida sem regra (ou com documentos conflitantes) a uma pessoa: o 1.1 da v2 e, na
 * vigência da v1, o 8.2. Vale o primeiro de um documento vigente na data.
 */
export const FORWARDING: GapBasis[] = [
  { ref: "regulamento-v2#1.1", note: "O item 1.1 do regulamento manda encaminhar para revisão humana a dúvida sobre regra ausente." },
  {
    ref: "regulamento-v1#8.2",
    note: "O item 8.2 do regulamento diz que, quando a resposta não está nos documentos, a dúvida vai para uma pessoa do atendimento.",
  },
];

/** Termos de resgate na pergunta normalizada. */
const REDEEM = String.raw`\b(resgat\w*|sacar|saque|saques|redeem\w*|withdraw\w*)\b`;
/** Termos de custo na pergunta normalizada ("pagamento" fica fora: é a liquidação). */
const COST = String.raw`\b(taxa|taxas|tarifa|tarifas|custo|custos|custa|custam|cobra|cobram|cobrad\w*|cobranc\w*|cobrar|pago|paga|pagar|pagam|pagamos|pagaria|multa|multas|penalidad\w*|fee|fees|cost|costs|charge\w*)\b`;

/**
 * AS LACUNAS DECLARADAS. O motor confere estes gatilhos antes da conta de datas e da busca: a busca acharia o item que
 * declara a lacuna ("O prazo de liquidação não está definido nesta base") e responderia com ele. Recusa e pedido de
 * recomendação vêm antes. A ordem importa: imposto antes de custo ("quanto pago de IR no resgate?").
 */
export const GAPS: Gap[] = [
  {
    id: "incomeTax",
    topic: "imposto de renda e tributos",
    text: "Os documentos não têm regras de imposto de renda nem de tributos.",
    basis: [
      { ref: "faq-v1#4.3", note: "A pergunta 4.3 da FAQ diz que a base não contém regras de declaração de imposto de renda." },
      { ref: "taxas-v1#2.1", note: "O item 2.1 da tabela de taxas diz que ela não define tributos." },
    ],
    // "ir" sozinho é verbo ("quero ir ao atendimento"): só conta perto de "declarar" ou de "pagar".
    triggers: [
      /imposto|tributo|come-?cotas|income tax|irpf|\bdeclar\w*\s+(?:isso\s+)?(?:o\s+|meu\s+|de\s+|do\s+|no\s+|pro\s+|para\s+o\s+)?ir\b|\bpag\w*\s+(o\s+|de\s+|do\s+|no\s+)?ir\b/,
    ],
  },
  {
    id: "eligibility",
    topic: "idade mínima e quem pode participar",
    text: "Os documentos não definem idade mínima nem quem pode participar.",
    basis: FORWARDING,
    // "menor", "cotista" e "idade" soltos ficam fora: "qual o menor prazo?", "sou cotista" e "idade do comprovante/aplicação".
    triggers: [
      /\bidade\s+minima\b(?!\s+d[ao]s?\s+(?:aplicac|aquisic|comprovante|cadastro|documento))|\bidade\s+(?:para|pra)\s+(?:investir|aplicar|participar|abrir|entrar|ser\s+cotista)\b|\b(?:maior|menor(?:es)?)\s+de\s+(?:idade|\d+)\b|\bquantos\s+anos\s+(?:precis\w*|tem\s+que|devo|deve|minimo|para\s+(?:investir|aplicar|participar|abrir|ser\s+cotista))\b|\bfilh[oa]s?\b|\bcriancas?\b|\b(?:pode|posso|podem)\s+ser\s+cotistas?\b|\bquem\s+(?:pode|podem)\s+(?:participar|(?:aplicar|investir)(?!\s+(?:no|em)\s+(?:meu\s+|seu\s+)?nome))\b/,
    ],
  },
  {
    id: "settlement",
    topic: "o prazo e a forma de pagamento do resgate",
    text: "Os documentos não definem quando nem como o dinheiro do resgate é pago. Eles só dizem a partir de quando você pode pedir o resgate.",
    basis: [
      { ref: "regulamento-v2#7.2", note: "O item 7.2 do regulamento diz que o prazo de liquidação não está definido." },
      { ref: "regulamento-v1#7.2", note: "O item 7.2 do regulamento só trata do prazo para pedir; o pagamento não está definido nos documentos." },
    ],
    // "cai" sozinho não conta ("se o saldo cai, perco dinheiro?"), nem "conta" ("posso resgatar com 20 dias de conta?").
    triggers: [
      /\bliquida\w*/,
      /\b(recebo|receber|recebe|recebemos)\b.{0,15}\b(dinheiro|valor|pagamento|resgate)\b/,
      /\bdinheiro\b.{0,40}\b(chega|chegam|chegar|creditad\w*|depositad\w*)\b/,
      /\b(chega|chegam)\b.{0,20}\bdinheiro\b/,
      /\bquando\b.{0,25}\bdinheiro\b.{0,25}\b(cai|caem|chega|chegam)\b/,
      /(?=.*\b(resgat\w*|sacar|saque)\b).*\bdinheiro\b.{0,40}\b(cai|caem|cair|entra|creditad\w*|depositad\w*)\b/,
      /\b(cai|caem|chega|chegam)\b.{0,30}\bdinheiro\b.{0,25}\b(resgat\w*|sacar|saque)\b/,
      /\b(resgat\w*|saque)\b.{0,25}\b(foi|sera|esta|ser)\s+pag[oa]\b/,
      /\b(em\s+)?quant[ao]s (horas|dias)\b.{0,40}\b(recebo|receber|recebe|cai|chega|pago|paga)\b/,
      /\b(recebo|receber|recebe|cai|chega|pago|paga)\b.{0,30}\bem quant[ao]s (horas|dias)\b/,
      /(?=.*\b(resgat\w*|sacar|saque|dinheiro|receb\w*|cai|chega|pago|paga)\b).*\b(horas|dias uteis)\b.{0,40}\b(depois|apos)\b.{0,20}\b(pedido|pedir|peco|solicita\w*)\b/,
      /(?=.*\b(resgat\w*|sacar|saque|dinheiro|liquida\w*)\b).*\b(onde|em que conta|em qual conta|para qual conta|para que conta|qual conta)\b.{0,40}\b(cai|caem|chega|recebo|receb\w*|deposit\w*|credit\w*|pago|paga)\b/,
      /\b(resgat\w*|sacar|saque)\b.{0,40}\b(pix|ted|banco|transfer\w*)\b/,
      /\b(pix|ted)\b.{0,40}\b(resgat\w*|sacar|saque)\b/,
    ],
  },
  {
    id: "redemptionCost",
    topic: "o custo do resgate",
    text: "Os documentos não definem se o resgate tem custo.",
    basis: FORWARDING,
    // Termo de custo e termo de resgate próximos, excluindo taxas da base (fixa/administração), pretérito e perguntas com prazo/data.
    triggers: [new RegExp(`${COST}[^?;]{0,25}${REDEEM}`), new RegExp(`${REDEEM}[^?;]{0,25}${COST}`)],
    exclude: [
      /\btaxa\s+(?:fixa|de\s+administracao)\b/,
      /\bpaguei\b|\b(?:foi|foram)\s+pag[oa]s?\b/,
      /\bprazos?\b|\bcarencia\b/,
      /\bquando\s+(?:posso|consigo|da\s+para|da\s+pra|pode|poderei)\b/,
      /\b(?:apliquei|aplicou|investi|investiu|adquiri|adquiriu|comprei\s+cotas)\b.{0,30}(?:\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\b|\b\d{1,2}\s+de\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b)/,
      /\b(?:com|ha|depois\s+de|apos|antes\s+d[eo]s?|menos\s+de)\s+\d{1,5}\s*-?\s*(?:dias?|days?)\b|\b\d{1,5}\s*-?\s*(?:dias?|days?)\s+(?:depois|atras)\b/,
    ],
  },
  {
    id: "exchangeRate",
    topic: "câmbio e spread",
    text: "Os documentos não definem câmbio nem spread.",
    basis: [{ ref: "taxas-v1#2.1", note: "O item 2.1 da tabela de taxas diz que ela não define câmbio nem spread." }],
    // "A taxa é em reais ou dólares?" não é câmbio: é a moeda da taxa, e o 2.1 responde.
    triggers: [/\bcambio\b|\bspread\b|\bcotacao do (dolar|real)\b|\bquanto (da|fica|vale)\b.{0,15}\bem reais\b|\bconvertid\w*\b.{0,20}\ba quanto\b|\bexchange rate\b/],
  },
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

/**
 * Um documento como a pessoa lê: cabeçalho, aviso de fictício e os itens, só com o número e o texto. O que serve à
 * busca e ao motor (palavras-chave, resposta simples, marcações) fica de fora. GET /documents/:id devolve isto.
 */
export function readableDocument(doc: SourceDocument): DocumentText {
  const { id, title, version, status, validFrom, validUntil, documentTitle, notice } = doc;
  return {
    id,
    title,
    version,
    status,
    validFrom,
    ...(validUntil ? { validUntil } : {}),
    documentTitle,
    notice,
    clauses: doc.clauses.map(({ section, text }) => ({ section, text })),
  };
}

/** As pastas da mesa: GET /documents, sem o texto. */
export const documents: DocumentSummary[] = documentTexts.map(({ id, title, version, status, validFrom, validUntil }) =>
  validUntil ? { id, title, version, status, validFrom, validUntil } : { id, title, version, status, validFrom },
);
