/** Textos da interface em português. É a forma de referência: en.ts precisa ter as mesmas chaves. */
export const pt = {
  appName: "Compliance Chat",
  tagline: "Tire dúvidas sobre regras, taxas e KYC, com o trecho exato da fonte em cada resposta.",
  modeMock: "Dados de exemplo",
  modeHttp: "API",
  healthDown: "API fora do ar",
  storeMemory: "dados em memória",
  storePostgres: "PostgreSQL",

  itemsTitle: "Itens",
  itemsEmpty: "Nenhum item ainda. Crie o primeiro acima.",
  itemsError: "Não foi possível carregar os itens.",
  retry: "Tentar de novo",
  loading: "Carregando",
  newTitle: "Título",
  newDescription: "Descrição (opcional)",
  add: "Adicionar",
  adding: "Adicionando",
  markDone: "Marcar como feito",
  markOpen: "Reabrir",
  statusDone: "Feito",
  statusOpen: "Em aberto",
  openCount: (open: number, total: number) => `${open} de ${total} em aberto`,
};

export type Texts = typeof pt;
