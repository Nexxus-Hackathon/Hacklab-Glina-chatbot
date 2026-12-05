import type { Index, Located } from "./corpus";
import { parseNumberWords } from "./operands";
import { STOPWORDS, SYNONYMS, normalize, stem, terms, textTerms, tokenize } from "./text";

/**
 * ASSUNTO QUE A BASE NÃO NOMEIA. Três tipos de pergunta dependem de uma coisa ter nome nos documentos:
 *
 * - COBRANÇA ("Qual a taxa de corretagem?", "Quanto custa o TED?"). A Tabela de Taxas é uma lista fechada de cobranças
 *   com nome (taxa fixa por aquisição, abertura e manutenção de conta, administração, performance, Pix para outro
 *   banco, segunda via de extrato). A palavra de cobrança ("taxa", "custa", "pago") casa com quase toda a tabela; o que
 *   diz se a resposta está nos documentos é o ASSUNTO da cobrança ("corretagem", "TED").
 * - EXISTÊNCIA ("Vocês têm aplicativo de celular?", "Existe cartão de crédito?"). Item vizinho ("acompanhar pelo
 *   extrato mensal") não diz que a coisa existe.
 *
 * O assunto é o que sobra do trecho da pergunta (de uma pontuação a outra) sem a palavra de cobrança ou de existência
 * e sem palavras de apoio, que não são nome de coisa (pedido, lugar, tempo, escrita de chat, verbo auxiliar, advérbio em
 * "-mente" e, só em pergunta de existência, substantivo de apoio como "possibilidade" e "opção"):
 *
 * - palavra do assunto que nenhum item vigente usa, nem o glossário da busca: a base não fala dessa coisa, e a resposta
 *   é "não sei", sem escolher item e sem chamar a IA ("taxa de corretagem na aplicação", "transferir para um banco no
 *   exterior", "taxa da B3", "aplicativo de celular"). Em "Aumentei minha aplicação, pago a taxa fixa?", "aumentei" é
 *   de outro trecho e não conta;
 * - cobrança com assunto conhecido: o item citado tem de nomear pelo menos uma palavra do assunto ("Tem taxa para
 *   mandar dinheiro por Pix?" → o item do Pix). Item que não nomeia nada dele não responde a pergunta;
 * - sem assunto ("Tem taxa?", "Quanto custa?"): nada a conferir.
 *
 * - FORMA DO PEDIDO ("Posso resgatar em bitcoin?", "Posso comprar cotas por boleto?", "Pago com cheque?"). Depois de
 *   uma operação (resgatar, aplicar, comprar, pagar, enviar...), a palavra logo depois de "em", "por" ("pelo",
 *   "pela"), "com" ou "via" diz a moeda, o meio, a forma ou o lugar do pedido. O item do prazo de resgate é
 *   verdadeiro, mas não diz nada sobre resgatar em bitcoin. Palavra que a base não tem: "não sei", antes da conta de
 *   datas, de dias e de cotas (`unknownQualifier`). Palavra que a base tem: o item principal tem de nomeá-la ("Posso
 *   pedir o resgate em dólar?" não se responde com o 7.2), fora da pergunta com prazo em dias (`namesQualifier`).
 *
 * Fora disso, entender paráfrase sem as palavras do item é o que a IA faz.
 */

/**
 * Palavras de cobrança, com flexões. Lista desta conferência: a busca continua com o glossário de text.ts, onde parte
 * delas ("pago", "paguei", "cobram", "custos") não é sinônimo de taxa.
 */
const CHARGE_WORD =
  /^(?:taxas?|tarifas?|cust(?:o|os|a|am|ar|aria|ariam|ou|ando)|cobr(?:a|am|ar|ou|aram|ado|ada|ados|adas|anca|ancas|ando|aria|ariam)|pag(?:o|a|os|as|ar|am|amos|aria|ariam|arei|ara|uei|ou|aram|ando)|fees?|costs?|charges?|charged)$/;

/**
 * Trecho que pergunta se uma coisa existe: "Vocês têm...", "vcs tem...", "Tem...", "Existe...", "A Plataforma
 * oferece...", com ou sem cumprimento ("Boa tarde vocês têm...") e pedido na frente ("Gostaria de saber se vocês
 * oferecem..."). "Mas tem...", "E tem..." e "Há algum..." ficam de fora: "há algum tempo abri a conta" conta tempo.
 */
const EXISTENCE = new RegExp(
  String.raw`^\s*(?:(?:ola|oi|bom dia|boa tarde|boa noite|prezad[oa]s?|por favor)\s+)*` +
    String.raw`(?:(?:gostaria|queria|quero|preciso|poderia|poderiam|pode|podem|sabe|sabem)\s+(?:de\s+)?(?:saber|me dizer|me informar|informar|dizer)\s+se\s+)?` +
    String.raw`(?:(?:voces|voce|vcs|vc|a plataforma|o fundo)\s+)?(?:tem|possui|possuem|oferece|oferecem|disponibiliza|disponibilizam|existe|existem)\b(?!\s+como\b)`,
);

/**
 * Substantivo de apoio: "existe a possibilidade de...", "tem a opção de...", "existe um lugar onde...", "algum canal
 * de...", "em formato de...", "por meio de...". O que se pergunta vem depois dele. Só fica de fora do assunto em
 * pergunta de existência (`ONLY_IN_EXISTENCE`): em cobrança, "o custo do meio de pagamento" e "a taxa por tipo de cota"
 * perguntam o preço de uma coisa que a Tabela de Taxas não nomeia.
 */
const SUPPORT_NOUN: ReadonlySet<string> = new Set([
  "possibilidade", "possibilidades", "opcao", "opcoes", "chance", "chances", "jeito", "forma", "formas", "formato",
  "maneira", "modo", "meio", "meios", "lugar", "canal", "canais", "exigencia", "necessidade", "tipo",
]);

/**
 * Palavras que não dizem o assunto: pedido ("quero"), existência ("existe", "oferecem"), lugar ("aqui") e tempo
 * ("mês", "semana"). Advérbio em "-mente" também não. Elas acompanham a coisa perguntada: produto, serviço ou tarifa de
 * fora, ao lado delas, continua sendo palavra que a base não conhece.
 */
const NOT_SUBJECT: ReadonlySet<string> = new Set([
  "quero", "queria", "gostaria", "favor",
  "existe", "existem", "possui", "possuem", "oferece", "oferecem", "disponibiliza", "disponibilizam",
  "aqui", "ai", "la", "ca",
  "mes", "meses", "semana", "semanas", "tempo", "tempos",
  // Quantidade, ordem e frequência não dizem o que se cobra: "toda vez", "no total", "só na primeira", "sempre".
  "vez", "vezes", "total", "todo", "toda", "todos", "todas", "primeiro", "primeira", "ultimo", "ultima",
  "sempre", "nunca", "apenas", "algo", "nada", "tudo", "pouco", "pouca", "poucos", "poucas",
  // Escrita de chat para palavras que a busca já descarta: "qto" (quanto), "vcs" (vocês), "tb" (também), "pq"
  // (porque), "hj" (hoje), "mto" (muito), "eh" (é), "né".
  "qto", "qnto", "qnt", "qt", "qta", "qtos", "qtas", "vc", "vcs", "tb", "tbm", "pq", "hj", "td", "oq", "eh", "ne", "mto", "mt",
  // Demonstrativo e contração que a lista da busca não traz: "nessa plataforma", "desse fundo", "pros meus".
  "nesse", "nessa", "nesses", "nessas", "neste", "nesta", "nestes", "nestas", "nisso", "nisto",
  "desse", "dessa", "desses", "dessas", "deste", "desta", "destes", "destas", "disso", "disto",
  "esses", "essas", "estes", "estas", "aquele", "aquela", "aqueles", "aquelas", "aquilo",
  "naquele", "naquela", "daquele", "daquela", "nele", "nela", "neles", "nelas", "deles", "delas",
  "pros", "pras", "dum", "duma",
  // Formas de "ser", "estar", "poder", "querer", "saber", "ficar" e "vir": "será que tem taxa?", "onde eu possa ver",
  // "gostaria de saber se", "pra ela ficar aberta", "já vem descontada".
  "sera", "seria", "era", "eram", "estao", "estava", "estavam", "poder", "possa", "possam", "poderia", "poderiam",
  "queira", "quer", "querem", "quiser", "saber", "sabe", "sabem", "sei", "ficar", "fica", "ficam", "fique", "vem", "vir",
  // Palavra de conversa e de cumprimento: "é de graça mesmo?", "então pago?", "obrigado".
  "mesmo", "mesma", "entao", "assim", "ainda", "afinal", "enfim", "alias", "talvez", "caso",
  "ola", "oi", "prezado", "prezada", "prezados", "prezadas", "obrigado", "obrigada",
  // "Conta ativa" e "conta aberta" são a conta de quem já é cliente.
  "ativa", "aberta",
]);
const ADVERB = /^\w{3,}mente$/;

/**
 * Quando a coisa acontece: "tem atendimento no sábado?", "à noite?", "existe revisão periódica?". Só não conta como
 * assunto em pergunta de existência: em cobrança ("quanto custa o atendimento à noite?"), o preço por dia ou horário
 * é coisa que a base não tem.
 */
const WHEN_WORD: ReadonlySet<string> = new Set([
  "manha", "tarde", "noite", "sabado", "sabados", "domingo", "domingos", "feriado", "feriados",
  "periodico", "periodica", "periodicos", "periodicas",
]);

/**
 * O que só fica de fora do assunto em pergunta de existência: quando a coisa acontece, o substantivo de apoio e "tirar"
 * ("existe atendimento pra tirar dúvida?"). Em cobrança contam: "cobram pra tirar dinheiro?" pergunta o preço do saque.
 */
const ONLY_IN_EXISTENCE: ReadonlySet<string> = new Set([...WHEN_WORD, ...SUPPORT_NOUN, "tirar", "tira", "tiro"]);

/**
 * O que só fica de fora do assunto em pergunta de cobrança: "de graça" e "grátis" dizem o preço, ao lado da palavra de
 * cobrança ("tem algum custo pra abrir conta ou é de graça?"). Em pergunta de existência contam: "Tem chat de graça?"
 * pergunta um preço que a base não tem.
 */
const ONLY_IN_CHARGE: ReadonlySet<string> = new Set(["graca", "gratis"]);

/** Locução de forma do pedido, por preposição: "por meio de", "em forma de", "via canal de". */
const QUALIFIER_LOCUTION: Readonly<Record<string, ReadonlySet<string>>> = {
  por: new Set(["meio", "meios"]),
  em: new Set(["forma", "formato"]),
  via: new Set(["canal", "canais"]),
};

/**
 * Locução que faz papel de preposição: "por meio de Pix", "em forma de token". O substantivo dela não é assunto nem em
 * cobrança ("Tem taxa para mandar dinheiro por meio de Pix?").
 */
const LOCUTION = /\b(?:por|pelo|pelos)\s+meios?\s+(?=d[aeo]s?\b)|\bem\s+(?:forma|formato)\s+(?=d[aeo]s?\b)/g;

/** Cumprimento no começo do trecho, sem vírgula depois: "Boa tarde vocês cobram...". */
const GREETING = /^\s*(?:(?:ola|oi|bom dia|boa tarde|boa noite|prezad[oa]s?)\s+)+/;

/** Substantivo de cobrança: o nome do que se cobra vem logo depois ("taxa fixa", "taxa de administração"). */
const CHARGE_NOUN = /^(?:taxas?|tarifas?|custos?|cobrancas?|fees?)$/;
/** Liga o substantivo de cobrança ao nome: "taxa de administração", "tarifa do Pix". */
const NAME_LINK: ReadonlySet<string> = new Set(["de", "da", "do", "das", "dos"]);
/** Marca de moeda ao lado de um valor: "US$ 10", "10 dólares", "R$ 5". */
const CURRENCY: ReadonlySet<string> = new Set(["us", "usd", "r", "dolar", "dolares", "real", "reais"]);

/**
 * Pontuação que separa trechos da pergunta. O ponto e a vírgula entre algarismos ("US$ 1.000", "item 2.1", "1,2% ao
 * ano") não separam.
 */
const BREAK = String.raw`(?:(?<!\d),|,(?!\d)|[;:?!])+|\.(?!\d)`;
const CLAUSE_BREAK = new RegExp(BREAK);
/** A mesma pontuação, guardada na divisão: os separadores ficam nas posições ímpares. */
const CLAUSE_BREAK_KEPT = new RegExp(`(${BREAK})`);

/**
 * Sigla com algarismo ("B3") é nome de coisa, mesmo que a busca descarte palavra com dígito. Versão de documento ("v2")
 * é da base, não assunto sem nome.
 */
const CODE = /^(?!v\d+$)[a-z]+\d[a-z0-9]*$/;

/**
 * Preposição que qualifica o pedido: "resgatar em bitcoin", "comprar por boleto", "pagar pelo boleto", "pagar com
 * cartão", "via TED". "no" e "na" ficam de fora: em "aplicar no meu nome sem mexer no app" dizem lugar de outra coisa.
 */
const QUALIFIER_PREPOSITION: ReadonlySet<string> = new Set(["em", "por", "pelo", "pela", "pelos", "pelas", "com", "via"]);

/**
 * As operações da base, como verbo ou substantivo: resgatar, sacar, aplicar, aportar, adquirir, comprar, investir,
 * pagar, transferir, enviar, mandar, depositar, receber, pedir, solicitar, converter. A preposição só diz a forma do
 * pedido logo depois de uma delas: em "entrar em contato", "dados em dia" ou "pela política", não há pedido.
 * Flexões escritas uma a uma onde o começo é de outra palavra: "aplicativo" e "aplicável" não são "aplicar",
 * "comprovante" não é "comprar", "investidor" não é "investir".
 */
const OPERATION =
  /^(?:resgat\w*|sac(?:ar|o|a|am|ou|ado|ada)|saques?|retir(?:ar|o|a|ou|ada|adas)|aplic(?:ar|o|a|am|amos|ou|ado|ada|ados|adas|acao|acoes|ando)|apliqu(?:ei|e|em)|aport\w*|adquir\w*|aquisic\w*|compr(?:ar|o|a|am|amos|ei|ou|ando|ado|ada|ados|adas|as)|invest(?:ir|i|e|imos|iu|indo|ido|imento|imentos)|pag(?:ar|o|a|am|amos|uei|ou|ando|amento|amentos)|transfer\w*|envi(?:ar|o|a|am|ei|ou|ado|ados|ada|adas|ando)|mand(?:ar|o|a|am|ei|ou|ando)|deposit\w*|receb\w*|pedi(?:r|do|dos)|peco|solicit\w*|convert\w*)$/;

/**
 * As operações de pedido: o que a pessoa quer fazer agora (resgatar, sacar, retirar, pedir, solicitar, receber). Em
 * pergunta com prazo em dias ou data da aplicação, "apliquei com cartão" ou "aportei via boleto" contam como a pessoa
 * aplicou, e o prazo não depende disso; "resgatar em bitcoin" continua sendo forma do pedido.
 */
const REQUEST_OPERATION = /^(?:resgat\w*|sac(?:ar|o|a|am|ou|ado|ada)|saques?|retir(?:ar|o|a|ou|ada|adas)|pedi(?:r|do|dos)|peco|solicit\w*|receb\w*)$/;

/** Quantas palavras, no máximo, entre a operação e a preposição: "resgatar meu dinheiro todo em bitcoin". */
const OPERATION_REACH = 4;

/**
 * Artigo, possessivo, demonstrativo e quantificador entre a preposição e a palavra que qualifica: "com o meu cartão",
 * "em cada aporte", "com pouco dinheiro".
 */
const DETERMINER: ReadonlySet<string> = new Set([
  "a", "o", "as", "os", "um", "uma", "uns", "umas", "meu", "minha", "meus", "minhas", "seu", "sua", "seus", "suas",
  "nosso", "nossa", "nossos", "nossas", "outro", "outra", "outros", "outras", "cada", "qualquer", "quaisquer",
  "este", "esta", "estes", "estas", "esse", "essa", "esses", "essas", "aquele", "aquela", "aqueles", "aquelas",
  "todo", "toda", "todos", "todas", "pouco", "pouca", "poucos", "poucas", "bastante",
]);

/**
 * Locuções e palavras de tempo que vêm depois das mesmas preposições sem qualificar o pedido: "por exemplo", "em
 * geral", "com certeza", "em vigor", "com base em", "em torno de", "em janeiro", "por ano", "em dia".
 */
const NOT_QUALIFIER = new RegExp(
  "^(?:exemplo|geral|seguida|breve|caso|relacao|certeza|vez|vezes|tudo|diante|frente|volta|torno|base|" +
    "vigor|media|cento|antecedencia|principio|inicio|fim|final|menos|" +
    "dia|dias|semana|semanas|mes|meses|ano|anos|hora|horas|minuto|minutos|" +
    "janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)$",
);

/** Os termos canônicos do glossário: são palavras que a base conhece, mesmo que nenhum item as escreva. */
const GLOSSARY: ReadonlySet<string> = new Set(SYNONYMS.values());

/** O texto tem palavra de cobrança. */
export function asksCharge(text: string): boolean {
  return tokenize(text).some((word) => CHARGE_WORD.test(word));
}

/**
 * O assunto: os termos do texto sem as palavras de cobrança e de apoio, mais as siglas com algarismo. `apart` são as
 * palavras que também ficam de fora neste trecho.
 */
export function subjectTerms(text: string, apart?: ReadonlySet<string>): string[] {
  const words = tokenize(text).filter((word) => !CHARGE_WORD.test(word) && !NOT_SUBJECT.has(word) && !ADVERB.test(word) && !apart?.has(word));
  return [...new Set([...terms(words.join(" ")), ...words.filter((word) => CODE.test(word))])];
}

/** Os termos de um item como a busca os conta: texto e palavras-chave. */
function itemTerms(item: Located): string[] {
  return textTerms([item.clause.text, ...(item.clause.keywords ?? [])].join(" "));
}

/**
 * As palavras que dizem a forma do pedido: a primeira palavra depois de "em", "por", "pelo", "com" ou "via" (passando
 * artigo, possessivo e quantificador), quando a preposição vem logo depois de uma operação, no mesmo trecho da
 * pergunta. Número, em algarismos ou por extenso ("com vinte dias" é prazo), palavra de apoio, palavra de cobrança,
 * mês e locução ("em vigor", "com menos de") não contam. `operation` escolhe quais operações contam.
 */
function qualifierWords(text: string, operation: RegExp = OPERATION): string[] {
  const found: string[] = [];
  for (const clause of text.split(CLAUSE_BREAK)) {
    const words = tokenize(clause);
    words.forEach((word, at) => {
      if (!QUALIFIER_PREPOSITION.has(word)) return;
      const before = words.slice(Math.max(0, at - OPERATION_REACH), at);
      if (!before.some((previous) => operation.test(previous))) return;
      let next = at + 1;
      const skipDeterminers = (): void => {
        while (next < words.length && DETERMINER.has(words[next] ?? "")) next++;
      };
      skipDeterminers();
      // "por meio de bitcoin", "em forma de token", "via canal do WhatsApp": a forma vem depois da locução. Fora dela
      // ("transferir pelo meio indicado", "com a forma de pagamento cartão"), o substantivo de apoio é a própria forma.
      if (QUALIFIER_LOCUTION[word]?.has(words[next] ?? "") && NAME_LINK.has(words[next + 1] ?? "")) {
        next += 2;
        skipDeterminers();
      }
      const qualifier = words[next];
      // Letra solta não é palavra: "R$" vira "r", e a busca também não conta palavra de uma letra.
      if (qualifier === undefined || qualifier.length < 2 || STOPWORDS.has(qualifier) || NOT_SUBJECT.has(qualifier) || ADVERB.test(qualifier)) return;
      if (NOT_QUALIFIER.test(qualifier) || CHARGE_WORD.test(qualifier) || /^\d/.test(qualifier)) return;
      if (parseNumberWords([qualifier]) !== undefined) return;
      found.push(qualifier);
    });
  }
  return [...new Set(found)];
}

/** Os termos da forma do pedido, como a busca os conta; a sigla com algarismo ("B3") entra inteira. */
export function qualifierTerms(text: string): string[] {
  return [...new Set(qualifierWords(text).flatMap((word) => (CODE.test(word) ? [word] : terms(word))))];
}

/** Termo que nenhum item vigente usa nem o glossário conhece. */
function unknownTerm(term: string, index: Index): boolean {
  return !index.documentFrequency.has(term) && !GLOSSARY.has(term);
}

/** As palavras da base na data (itens, palavras-chave e títulos), por radical. */
const baseWords = new WeakMap<Index, Map<string, string[]>>();

function wordsByStem(index: Index): Map<string, string[]> {
  const cached = baseWords.get(index);
  if (cached) return cached;
  const texts = index.docs.flatMap((doc) => [doc.documentTitle, ...doc.clauses.flatMap((clause) => [clause.text, ...(clause.keywords ?? [])])]);
  const byStem = new Map<string, string[]>();
  for (const word of new Set(tokenize(texts.join(" ")))) byStem.set(stem(word), [...(byStem.get(stem(word)) ?? []), word]);
  baseWords.set(index, byStem);
  return byStem;
}

/** Quantas letras a palavra tem depois do começo que divide com a outra. */
function tailAfterShared(word: string, other: string): number {
  let shared = 0;
  while (shared < word.length && shared < other.length && word[shared] === other[shared]) shared++;
  return word.length - shared;
}

/**
 * A base conhece a palavra: ela está no glossário, ou uma palavra da base tem o mesmo radical e só muda o fim
 * ("dólares" e "dólar", "operações" e "operação", "cadastrais" e "cadastro"). O radical de 6 letras sozinho junta
 * palavras diferentes ("aplicativo" e "aplicável"): até 3 letras depois do começo comum é flexão; mais que isso, é
 * outra palavra.
 */
function knownWord(word: string, index: Index): boolean {
  if (CODE.test(word)) return false;
  if (SYNONYMS.has(word) || GLOSSARY.has(word)) return true;
  // Pelas palavras do texto, não pelos termos da busca: "plataforma" é da base, mesmo fora da busca (genérica).
  return (wordsByStem(index).get(stem(word)) ?? []).some((other) => tailAfterShared(word, other) <= 3);
}

/**
 * A forma do pedido tem palavra que a base não conhece ("resgatar em bitcoin", "pagar com cheque"). Com `timed`
 * (pergunta com prazo em dias ou data da aplicação), só a forma de uma operação de pedido conta.
 */
export function unknownQualifier(question: string, index: Index, timed = false): boolean {
  return qualifierWords(question, timed ? REQUEST_OPERATION : OPERATION).some((word) => !knownWord(word, index));
}

/** Os termos dos itens da Tabela de Taxas vigente: os nomes das cobranças que a base tem. */
const feeTableTerms = new WeakMap<Index, Set<string>>();

function feeTerms(index: Index): Set<string> {
  const cached = feeTableTerms.get(index);
  if (cached) return cached;
  const fees = index.docs.filter((doc) => doc.title === "Taxas");
  const found = new Set(fees.flatMap((doc) => doc.clauses.flatMap((clause) => textTerms([clause.text, ...(clause.keywords ?? [])].join(" ")))));
  feeTableTerms.set(index, found);
  return found;
}

/** Algarismo, número por extenso ou marca de moeda: parte de um valor ("US$ 10", "dez dólares", "1,2"). */
function valueWord(word: string): boolean {
  return /^\d/.test(word) || CURRENCY.has(word) || parseNumberWords([word]) !== undefined;
}

/**
 * O trecho nomeia uma cobrança da base: logo depois de "taxa", "tarifa", "custo" ou "cobrança" vem um nome da Tabela de
 * Taxas ("taxa fixa", "taxa de administração", "tarifa do Pix") ou o valor dela ("a taxa de US$ 10 é cobrada...").
 * Depois de um valor, "de" abre outro nome, que também tem de ser da tabela ("taxa de 10% de corretagem" não é).
 * Aí a pergunta é sobre uma cobrança que a base tem, e o resto da frase ("em toda aquisição ou só na primeira?",
 * "é cobrada à parte?", "meu assessor disse que...") diz como ela se aplica, não outra coisa cobrada.
 * Outra cobrança no mesmo trecho com nome que não é da tabela ("taxa de custódia da taxa fixa") desfaz isso.
 */
function namesBaseCharge(clause: string, index: Index): boolean {
  const words = tokenize(clause);
  const names = feeTerms(index);
  let named = false;
  for (const [at, word] of words.entries()) {
    if (!CHARGE_NOUN.test(word)) continue;
    let next = at + 1;
    const skipLink = (): void => {
      if (NAME_LINK.has(words[next] ?? "")) next++;
      while (DETERMINER.has(words[next] ?? "")) next++;
    };
    skipLink();
    let value = false;
    while (next < words.length && valueWord(words[next] ?? "")) {
      value = true;
      next++;
    }
    if (value) {
      // Valor sem "de" depois: o valor é o que identifica a cobrança.
      if (!NAME_LINK.has(words[next] ?? "")) {
        named = true;
        continue;
      }
      skipLink();
    }
    // Palavra sem termo (verbo auxiliar, preposição) não é nome: "a taxa é...", "a taxa para...".
    const nameTerms = terms(words[next] ?? "");
    if (nameTerms.length === 0) continue;
    if (!nameTerms.some((term) => names.has(term))) return false;
    named = true;
  }
  return named;
}

/**
 * NOME DE CLIENTE PARA UMA COBRANÇA DA BASE. Quem pergunta nem sempre usa o nome da Tabela de Taxas: "uma parte do
 * lucro" é a taxa de performance, "criar cadastro" é a abertura de conta, "mensalidade da conta" é a manutenção de
 * conta. Só vale em trecho de cobrança ou de existência que ainda não nomeia uma cobrança da base: "Quanto rende o
 * fundo?" não é pergunta de taxa, e "a taxa de administração incide sobre o rendimento?" já diz qual cobrança é.
 * Cada nome troca para palavras que a Tabela de Taxas usa; a busca, o filtro de assunto e a conferência da IA veem a
 * mesma troca (`customerChargeText`).
 */
/**
 * O ganho é o da aplicação de quem pergunta. Quando o resto do trecho fala de outra coisa ("ganho de capital",
 * "rendimento da poupança", "lucro no extrato", "fundo de outro banco"), ele fica como está e segue para o filtro de
 * assunto, que não o conhece.
 */
const GAIN = String.raw`(?:lucro|lucros|rendimento|rendimentos|ganho|ganhos)\b(?!\s+de\s+capital\b)(?![^,;:?!]*\b(?:poupanca|cdi|cdb|lci|lca|selic|tesouro|cupom|cupons|dividendos?|dolar|dolares|extrato|imposto|acao|acoes|bolsa|bitcoin|cripto\w*|imove(?:l|is)|imobiliari[oa]s?|aluguel|salario|outr[oa]s?\s+(?:banco|bancos|plataforma|corretora|fundo|fundos|produto|produtos|instituicao|lugar))\b)`;

const CUSTOMER_CHARGE_NAMES: readonly { pattern: RegExp; base: string; when?: RegExp }[] = [
  // parte, percentual ou comissão sobre o ganho: a taxa de performance
  {
    pattern: new RegExp(String.raw`\b(?:(?:uma|a)\s+)?(?:parte|percentual|porcentagem|fatia|comissao)\s+(?:do|dos|sobre\s+o|sobre\s+os|no|nos)\s+(?:meu\s+|meus\s+)?${GAIN}`, "g"),
    base: "taxa de performance",
  },
  { pattern: new RegExp(String.raw`\bsobre\s+(?:o\s+|os\s+)?(?:meu\s+|meus\s+)?${GAIN}`, "g"), base: "de performance" },
  // criar ou abrir o cadastro ou a conta, e fazer o cadastro: a abertura de conta. "Fazer a conta" é calcular.
  {
    pattern: /\b(?:(?:criar|crio|cria|abrir|abro|abre)\s+(?:(?:o|a|um|uma|meu|minha)\s+)?(?:cadastro|conta)|(?:fazer|faco|faz)\s+(?:(?:o|um|meu)\s+)?cadastro)\b/g,
    base: "abertura de conta",
  },
  // mensalidade de quem já tem conta: a manutenção de conta. Sem "conta" no trecho ("mensalidade do aplicativo"),
  // a palavra fica como está, e o resto do trecho ainda é conferido.
  { pattern: /\b(?:uma\s+|alguma\s+|a\s+)?mensalidades?\b/g, base: "taxa de manutencao", when: /\bconta\b/ },
];

/** A pergunta com os nomes de cliente de cobrança trocados pelos da Tabela de Taxas, trecho a trecho. */
export function customerChargeText(text: string, index: Index): string {
  const parts = normalize(text).split(CLAUSE_BREAK_KEPT);
  let changed = false;
  const out = parts.map((part, at) => {
    // os separadores ficam nas posições ímpares
    if (at % 2 === 1 || !(asksCharge(part) || EXISTENCE.test(part)) || namesBaseCharge(part, index)) return part;
    let clause = part;
    for (const { pattern, base, when } of CUSTOMER_CHARGE_NAMES) {
      if (when && !when.test(clause)) continue;
      clause = clause.replace(pattern, ` ${base} `);
    }
    if (clause !== part) changed = true;
    return clause;
  });
  return changed ? out.join("") : text;
}

/**
 * O nome que vem depois de "taxa de", "tarifa de", "custo de" ou "cobrança de" é palavra que a base não tem. Aqui a
 * palavra é conferida inteira (`knownWord`): em "taxa de cancelamento", o radical é o de "cancelar conta", palavra-chave
 * do encerramento da conta, que não é uma cobrança.
 */
function unknownChargeName(clause: string, index: Index): boolean {
  const words = tokenize(clause);
  return words.some((word, at) => {
    if (!CHARGE_NOUN.test(word) || !NAME_LINK.has(words[at + 1] ?? "")) return false;
    let next = at + 2;
    while (DETERMINER.has(words[next] ?? "")) next++;
    const name = words[next];
    if (name === undefined || valueWord(name) || CHARGE_WORD.test(name) || NOT_SUBJECT.has(name) || ADVERB.test(name)) return false;
    return terms(name).length > 0 && !knownWord(name, index);
  });
}

/**
 * Algum trecho de cobrança ou de existência tem, no assunto, palavra que nenhum item vigente usa nem o glossário
 * conhece, ou dá à cobrança um nome que a base não tem. A resposta é "não sei", sem item. Trecho que nomeia uma
 * cobrança da base não conta: palavra de fora ali é do resto da frase, e a pergunta segue para a busca e para a IA,
 * que ainda têm de citar item que nomeie o assunto.
 */
export function unknownSubject(question: string, index: Index): boolean {
  return question.split(CLAUSE_BREAK).some((part) => {
    const clause = normalize(part).replace(GREETING, "");
    const charge = asksCharge(clause);
    if (!charge && !EXISTENCE.test(clause)) return false;
    if (namesBaseCharge(clause, index)) return false;
    return subjectTerms(charge ? clause.replace(LOCUTION, " ") : clause, charge ? ONLY_IN_CHARGE : ONLY_IN_EXISTENCE).some((term) => unknownTerm(term, index)) || unknownChargeName(clause, index);
  });
}

/**
 * Os itens (o escolhido e, se ele é da FAQ, o oficial) nomeiam o assunto da cobrança. Verdadeiro também quando a
 * pergunta não é de cobrança ou não tem assunto.
 */
export function namesCharge(question: string, items: readonly Located[]): boolean {
  if (!asksCharge(question)) return true;
  const subject = subjectTerms(question, ONLY_IN_CHARGE);
  if (subject.length === 0) return true;
  const named = new Set(items.flatMap(itemTerms));
  return subject.some((term) => named.has(term));
}

/**
 * Os itens (o escolhido e, se ele é da FAQ, o oficial) nomeiam cada forma do pedido ("Posso pedir o resgate em
 * dólar?" não se responde com o 7.2, que não fala da moeda do resgate). Verdadeiro também quando a pergunta não diz a
 * forma do pedido.
 */
export function namesQualifier(question: string, items: readonly Located[]): boolean {
  const qualifiers = qualifierTerms(question);
  if (qualifiers.length === 0) return true;
  const named = new Set(items.flatMap(itemTerms));
  return qualifiers.every((term) => named.has(term));
}
