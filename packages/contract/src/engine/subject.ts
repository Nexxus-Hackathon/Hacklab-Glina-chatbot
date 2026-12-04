import type { Index, Located } from "./corpus";
import { SYNONYMS, normalize, terms, textTerms, tokenize } from "./text";

/**
 * ASSUNTO QUE A BASE NÃO NOMEIA. Dois tipos de pergunta dependem de uma coisa ter nome nos documentos:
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
 * Pergunta sem cobrança nem existência não passa por aqui: entender paráfrase sem as palavras do item é o que a IA faz.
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
 * Algum trecho de cobrança ou de existência tem, no assunto, palavra que nenhum item vigente usa nem o glossário
 * conhece. A resposta é "não sei", sem item.
 */
export function unknownSubject(question: string, index: Index): boolean {
  return question
    .split(CLAUSE_BREAK)
    .filter((clause) => asksCharge(clause) || EXISTENCE.test(normalize(clause)))
    .some((clause) => subjectTerms(clause).some((term) => !index.documentFrequency.has(term) && !GLOSSARY.has(term)));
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
