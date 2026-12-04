import type { Index, Located } from "./corpus";
import { parseNumberWords } from "./operands";
import { SYNONYMS, normalize, terms, textTerms, tokenize } from "./text";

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
 * e sem palavras de apoio (pedido, lugar, tempo, advérbio em "-mente"):
 *
 * - palavra do assunto que nenhum item vigente usa, nem o glossário da busca: a base não fala dessa coisa, e a resposta
 *   é "não sei", sem escolher item e sem chamar a IA ("taxa de corretagem na aplicação", "transferir para um banco no
 *   exterior", "taxa da B3", "aplicativo de celular"). Em "Aumentei minha aplicação, pago a taxa fixa?", "aumentei" é
 *   de outro trecho e não conta;
 * - cobrança com assunto conhecido: o item citado tem de nomear pelo menos uma palavra do assunto ("Tem taxa para
 *   mandar dinheiro por Pix?" → o item do Pix). Item que não nomeia nada dele não responde a pergunta;
 * - sem assunto ("Tem taxa?", "Quanto custa?"): nada a conferir.
 *
 * - FORMA DO PEDIDO ("Posso resgatar em bitcoin?", "Posso comprar cotas por boleto?", "Pago com cheque?"). A palavra
 *   logo depois de "em", "por" ("pelo", "pela"), "com" ou "via" diz a moeda, o meio, a forma ou o lugar do pedido. O item do prazo de
 *   resgate é verdadeiro, mas não diz nada sobre resgatar em bitcoin. Palavra que nenhum item vigente usa: "não sei",
 *   como no assunto da cobrança. Palavra que a base usa: o item citado tem de nomeá-la ("Posso pedir o resgate em
 *   dólar?" não se responde com o 7.2, que não fala da moeda do resgate).
 *
 * Fora disso, entender paráfrase sem as palavras do item é o que a IA faz.
 */

/**
 * Palavras de cobrança, com flexões. Lista desta conferência: a busca continua com o glossário de text.ts, onde parte
 * delas ("pago", "paguei", "cobram", "custos") não é sinônimo de taxa.
 */
const CHARGE_WORD =
  /^(?:taxas?|tarifas?|cust(?:o|os|a|am|ar|aria|ariam|ou|ando)|cobr(?:a|am|ar|ou|aram|ado|ada|ados|adas|anca|ancas|ando|aria|ariam)|pag(?:o|a|os|as|ar|am|amos|aria|ariam|arei|ara|uei|ou|aram|ando)|fees?|costs?|charges?|charged)$/;

/** Trecho que pergunta se uma coisa existe: "Vocês têm...", "Tem...", "Existe...", "A Plataforma oferece...". */
const EXISTENCE = /^\s*(?:(?:voces|a plataforma|o fundo)\s+)?(?:tem|possui|possuem|oferece|oferecem|disponibiliza|disponibilizam|existe|existem)\b(?!\s+como\b)/;

/**
 * Palavras que não dizem o assunto: pedido ("quero"), existência ("existe", "oferecem"), lugar ("aqui") e tempo
 * ("mês"). Advérbio em "-mente" também não.
 */
const NOT_SUBJECT: ReadonlySet<string> = new Set([
  "quero", "queria", "gostaria", "favor",
  "existe", "existem", "possui", "possuem", "oferece", "oferecem", "disponibiliza", "disponibilizam",
  "aqui", "ai", "la", "ca",
  "mes", "meses", "semana", "semanas",
]);
const ADVERB = /^\w{3,}mente$/;

/** Pontuação que separa trechos da pergunta. O ponto entre algarismos ("US$ 1.000", "item 2.1") não separa. */
const CLAUSE_BREAK = /[,;:?!]+|\.(?!\d)/;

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
 * Artigo, possessivo, "cada" e "qualquer" entre a preposição e a palavra que qualifica: "com o meu cartão", "em cada
 * aporte".
 */
const DETERMINER: ReadonlySet<string> = new Set([
  "a", "o", "as", "os", "um", "uma", "uns", "umas", "meu", "minha", "meus", "minhas", "seu", "sua", "seus", "suas",
  "nosso", "nossa", "cada", "qualquer", "este", "esta", "esse", "essa", "aquele", "aquela",
]);

/**
 * Locuções e palavras de tempo que vêm depois das mesmas preposições sem qualificar o pedido: "por exemplo", "em
 * geral", "com certeza", "em janeiro", "por vez".
 */
const NOT_QUALIFIER = new RegExp(
  "^(?:exemplo|geral|seguida|breve|caso|relacao|certeza|vez|vezes|tudo|todo|toda|todos|todas|diante|frente|" +
    "vigor|media|cento|antecedencia|principio|inicio|fim|final|menos|ano|anos|hora|horas|minuto|minutos|" +
    "janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)$",
);

/** Os termos canônicos do glossário: são palavras que a base conhece, mesmo que nenhum item as escreva. */
const GLOSSARY: ReadonlySet<string> = new Set(SYNONYMS.values());

/** O texto tem palavra de cobrança. */
export function asksCharge(text: string): boolean {
  return tokenize(text).some((word) => CHARGE_WORD.test(word));
}

/** O assunto: os termos do texto sem as palavras de cobrança e de apoio, mais as siglas com algarismo. */
export function subjectTerms(text: string): string[] {
  const words = tokenize(text).filter((word) => !CHARGE_WORD.test(word) && !NOT_SUBJECT.has(word) && !ADVERB.test(word));
  return [...new Set([...terms(words.join(" ")), ...words.filter((word) => CODE.test(word))])];
}

/** Os termos de um item como a busca os conta: texto e palavras-chave. */
function itemTerms(item: Located): string[] {
  return textTerms([item.clause.text, ...(item.clause.keywords ?? [])].join(" "));
}

/**
 * A forma do pedido: o termo da primeira palavra depois de "em", "por", "pelo", "com" ou "via" (passando artigo e
 * possessivo), ou a sigla com algarismo. Número, em algarismos ou por extenso ("com vinte dias" é prazo), palavra de
 * apoio, palavra de cobrança, mês e locução ("por exemplo", "com menos de") não contam.
 */
export function qualifierTerms(text: string): string[] {
  const words = tokenize(text);
  const found: string[] = [];
  words.forEach((word, at) => {
    if (!QUALIFIER_PREPOSITION.has(word)) return;
    let next = at + 1;
    while (next < words.length && DETERMINER.has(words[next] ?? "")) next++;
    const qualifier = words[next];
    if (qualifier === undefined || NOT_SUBJECT.has(qualifier) || ADVERB.test(qualifier) || NOT_QUALIFIER.test(qualifier) || CHARGE_WORD.test(qualifier)) return;
    if (parseNumberWords([qualifier]) !== undefined) return;
    found.push(...(CODE.test(qualifier) ? [qualifier] : terms(qualifier)));
  });
  return [...new Set(found)];
}

/** Termo que nenhum item vigente usa nem o glossário conhece. */
function unknownTerm(term: string, index: Index): boolean {
  return !index.documentFrequency.has(term) && !GLOSSARY.has(term);
}

/**
 * Algum trecho de cobrança ou de existência tem, no assunto, palavra que nenhum item vigente usa nem o glossário
 * conhece; ou a forma do pedido é palavra assim ("em bitcoin"). A resposta é "não sei", sem item.
 */
export function unknownSubject(question: string, index: Index): boolean {
  const clauses = question.split(CLAUSE_BREAK);
  const unknownCharge = clauses
    .filter((clause) => asksCharge(clause) || EXISTENCE.test(normalize(clause)))
    .some((clause) => subjectTerms(clause).some((term) => unknownTerm(term, index)));
  return unknownCharge || qualifierTerms(question).some((term) => unknownTerm(term, index));
}

/**
 * Os itens (o escolhido e, se ele é da FAQ, o oficial) nomeiam o assunto da cobrança. Verdadeiro também quando a
 * pergunta não é de cobrança ou não tem assunto.
 */
export function namesCharge(question: string, items: readonly Located[]): boolean {
  if (!asksCharge(question)) return true;
  const subject = subjectTerms(question);
  if (subject.length === 0) return true;
  const named = new Set(items.flatMap(itemTerms));
  return subject.some((term) => named.has(term));
}

/**
 * Os itens (o escolhido e, se ele é da FAQ, o oficial) nomeiam cada forma do pedido. Verdadeiro também quando a
 * pergunta não qualifica o pedido.
 */
export function namesQualifier(question: string, items: readonly Located[]): boolean {
  const qualifiers = qualifierTerms(question);
  if (qualifiers.length === 0) return true;
  const named = new Set(items.flatMap(itemTerms));
  return qualifiers.every((term) => named.has(term));
}
