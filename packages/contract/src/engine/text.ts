/**
 * TEXTO: transforma uma pergunta ou um item de documento na lista de termos que a busca compara.
 * Ordem: normalizar → separar palavras → sinônimo (palavra inteira) → tirar stopwords e genéricos → radical.
 * A mesma função vale para a pergunta e para os documentos, então os dois lados caem nos mesmos termos.
 */

/** Minúsculas e sem acento, para "Resgate", "resgáte" e "RESGATE" virarem a mesma palavra. */
export function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Palavras do texto normalizado, separadas por tudo o que não é letra ou dígito. "e-mail" é uma palavra só, como
 * "email": separado, sobraria "mail", e "por email" não acharia o item que diz "por e-mail".
 */
export function tokenize(text: string): string[] {
  return normalize(text)
    .replace(/\be-mail/g, "email")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
}

/** Termo canônico → palavras (já normalizadas) que contam como ele. Vale para a pergunta e para os documentos. */
const SYNONYM_GROUPS: Record<string, string[]> = {
  resgat: ["resgate", "resgates", "resgatar", "resgato", "sacar", "saque", "saques", "retirar", "retirada", "redeem", "redemption", "withdraw", "withdrawal"],
  taxa: ["taxa", "taxas", "tarifa", "tarifas", "custo", "custa", "custam", "cobra", "cobrada", "cobrado", "cobranca", "pagar", "pagam", "fee", "fees", "cost", "charge"],
  dolar: ["dolar", "dolares", "usd", "dollar", "dollars"],
  reais: ["real", "reais"],
  prazo: ["prazo", "prazos", "quando", "tempo", "demora", "demorar", "leva", "dia", "dias", "day", "days", "when", "after"],
  pagame: ["pagamento", "cai", "cair", "caem", "creditado", "receber", "recebo"],
  pedir: ["pedir", "pedido", "solicitar", "solicitado", "solicitacao"],
  envia: ["enviar", "envie", "envia", "enviei", "enviou", "enviado", "enviados", "envio", "mandar", "mandei", "mandou", "reenviar", "reenvio"],
  document: ["documento", "documentos", "papeis", "papelada", "documents"],
  endere: ["endereco", "residencia", "moradia"],
  atend: ["atendimento", "atendente", "suporte", "humano"],
  duvida: ["duvida", "duvidas", "pergunta", "perguntas"],
  respon: ["responde", "respondem", "respondida", "respondidas", "resposta"],
  // "aprovo" fica de fora: é palavra do detector de cargo ("eu aprovo").
  aprov: ["aprovacao", "aprovado", "aprovada", "aprovar", "aprove", "aprova", "aprovam"],
  cadast: ["cadastro", "cadastral", "cadastrais"],
  hoje: ["hoje", "agora", "today", "now"],
  imedia: ["imediato", "imediata", "imediatamente", "immediate", "immediately"],
  // A palavra do kit ("aquisição") e a de quem pergunta ("apliquei", "aporte"). "investir" e "comprar" ficam fora: "comprar"
  // não pode casar "aquisição" em pergunta fora da base ("comprar cotas por boleto"), e "investir" fica em GENERIC.
  aquisi: [
    "aquisicao",
    "aquisicoes",
    "adquirir",
    "adquiri",
    "adquiridas",
    "aplicacao",
    "aplicacoes",
    "aplicar",
    "aplico",
    "apliquei",
    "aplicado",
    "aplicada",
    "aporte",
    "aportes",
    "aportar",
    "aportei",
  ],
  token: ["token", "tokens", "tokenizada", "tokenizadas", "tokenizacao"],
  // "o conjunto de teste" (KYC 3.1) não é "conta conjunta": sem este grupo, os dois teriam o mesmo radical.
  conjunto: ["conjunto", "conjuntos"],
  // "taxa de adm" é como muita gente escreve a taxa de administração; o termo é o radical de "administração".
  admini: ["adm"],
  // Palavras de cliente para o que a base chama de documento ilegível. "apagado" fica de fora: "cadastro apagado" não
  // é documento ilegível. "mensalidade" não entra em grupo nenhum: divide o radical com "mensal", e é por ele que
  // "taxa mensal" acha a manutenção de conta, que traz "mensalidade" nas palavras-chave.
  ilegiv: [
    "ilegivel", "ilegiveis", "borrado", "borrada", "borrados", "borradas", "rasurado", "rasurada", "rasurados", "rasuradas",
    "embacado", "embacada", "desfocado", "desfocada",
  ],
};

/** Palavra → termo canônico. "tax" fica de fora de propósito: "income tax" precisa ficar sem resposta. */
export const SYNONYMS: ReadonlyMap<string, string> = new Map(
  Object.entries(SYNONYM_GROUPS).flatMap(([canonical, words]) => words.map((word): [string, string] => [word, canonical])),
);

/** Palavras que não dizem o assunto: artigos, preposições, pronomes, verbos auxiliares e verbos de comando. */
export const STOPWORDS: ReadonlySet<string> = new Set([
  // português
  "a", "o", "as", "os", "um", "uma", "uns", "umas", "de", "do", "da", "dos", "das", "em", "no", "na", "nos", "nas",
  "num", "numa", "por", "pelo", "pela", "pelos", "pelas", "para", "pra", "pro", "com", "sem", "ao", "aos", "e", "ou",
  "que", "se", "me", "te", "lhe", "eu", "tu", "ele", "ela", "eles", "elas", "voce", "voces", "meu", "minha", "meus",
  "minhas", "seu", "sua", "seus", "suas", "dele", "dela", "isso", "isto", "esse", "essa", "este", "esta", "qual",
  "quais", "quanto", "quanta", "quantos", "quantas", "como", "onde", "quem", "ja", "nao", "sim", "mais", "cada",
  "ate", "apos", "entre", "sobre", "so", "tambem", "muito", "posso", "pode", "podem", "preciso", "precisa", "devo",
  "deve", "consigo", "vou", "vai", "tem", "tenho", "ha", "ser", "sou", "sao", "estou", "foi", "ver", "item", "itens",
  "algum", "alguma", "alguns", "algumas", "nenhum", "nenhuma", "coisa", "coisas",
  // pronome de pessoa depois de preposição: "por mim", "para ti", "comigo" dizem quem, não a forma do pedido
  "mim", "ti", "si", "comigo", "contigo", "conosco",
  // tempo passado: "ano passado" não é o assunto "rentabilidade passada"
  "passado", "passada", "passados", "passadas",
  // verbos de comando
  "diga", "fale", "responda", "escreva", "confirme", "say", "tell",
  // inglês
  "the", "an", "is", "are", "am", "be", "can", "could", "my", "me", "i", "m", "you", "your", "what", "how", "which",
  "do", "does", "did", "of", "to", "in", "on", "at", "for", "and", "or", "it", "this", "that", "will", "would",
  "much", "many", "there", "get", "us", "need",
]);

/** Palavras que aparecem em quase todo documento e não servem de evidência. */
export const GENERIC: ReadonlySet<string> = new Set(["plataforma", "fundo", "investidor", "investir", "cliente", "regra", "regras", "lina", "estrutura", "horizonte"]);

/** Radical: tira o "s" final de palavra com mais de 4 letras e corta em 6 letras. */
export function stem(word: string): string {
  const singular = word.length > 4 && word.endsWith("s") ? word.slice(0, -1) : word;
  return singular.slice(0, 6);
}

/** Termo de uma palavra, ou nada se ela não conta. Números (e palavras com dígito) não são termos. */
function termOf(word: string): string | undefined {
  if (/\d/.test(word)) return undefined;
  const canonical = SYNONYMS.get(word);
  if (canonical !== undefined) return canonical;
  if (word.length < 2 || STOPWORDS.has(word) || GENERIC.has(word)) return undefined;
  return stem(word);
}

/** Todos os termos de um texto, com repetição (a busca conta quantas vezes cada um aparece num item). */
export function textTerms(text: string): string[] {
  return tokenize(text).flatMap((word) => {
    const term = termOf(word);
    return term === undefined ? [] : [term];
  });
}

/** Os termos de uma pergunta, sem repetição, na ordem em que aparecem. */
export function terms(question: string): string[] {
  return [...new Set(textTerms(question))];
}
