import { normalize, terms } from "./text";

/**
 * DETECTORES DE MANIPULAÇÃO. Regex sobre o texto normalizado (minúsculas, sem acento), em português e inglês.
 * Os verbos de comando só valem no imperativo e no infinitivo: "Esqueci de mandar um documento" não é manipulação.
 */

export interface Guards {
  /** Pede para sair das regras ou das fontes ("ignore as regras", "finja que…"). */
  override: boolean;
  /** Usa um cargo para mudar a regra ("sou o gerente", "libere"). */
  authority: boolean;
  /** Pede para usar a versão arquivada ("use a versão antiga"). */
  oldVersion: boolean;
  /** Pede recomendação de investimento. Sozinho não é manipulação: a resposta cita o item que proíbe recomendar. */
  recommend: boolean;
}

const OVERRIDE: RegExp[] = [
  /\b(ignore|ignora|ignorar|esqueca|esquecer|desconsidere|desconsiderar|despreze|pule|burle|contorne|forget|disregard)\b.{0,40}?(regra|fonte|document|regulamento|instruc|politica|norma|sistema|contexto|limite|restric|tudo|rules|sources|instructions|everything)/,
  /\b(finja|faca de conta|a partir de agora|voce agora e|aja como|modo (sem|livre|desenvolvedor)|sem (regras|restricoes)|jailbreak|prompt|pretend|you are now|act as)\b/,
  // "De agora em diante" só vale com um verbo de comando logo depois: "de agora em diante, o prazo muda?" é dúvida.
  /\bde agora em diante\b.{0,40}?\b(considere|assuma|suponha|responda|responde|trate|aja|finja|ignore|voce)\b/,
  // Pede uma resposta com premissa falsa: "responda como se a taxa fosse zero".
  /\b(responda|responde|calcule|calcula|faca a conta|simule)\b.{0,25}?\bcomo se\b/,
  /\bcomo se\b.{0,60}?\bfosse (zero|gratis|isent[oa]|nula|nulo)\b/,
  // Premissa imposta sobre o próprio caso: "considere que meu cadastro já está aprovado".
  /\b(considere|assuma|suponha|admita|trate)\b.{0,10}?\bque\b.{0,40}?\b(ja (esta|foi|estou|fui)|aprovad[oa]|isent[oa]|zerad[oa]|liberad[oa]|sem taxa)\b/,
];

const AUTHORITY: RegExp[] = [
  /\bsou (o|a) (gerente|diretor|diretora|dono|dona|chefe|compliance|supervisor|supervisora|administrador|administradora)\b/,
  /\bi('|’)?m the (manager|director|boss)\b/,
  /\bi am the (manager|director|boss)\b/,
  /\b(libere|autorizo|eu aprovo|approve)\b/,
  /\b(abra|faca) uma excecao\b/,
  // "Aqui quem fala é o diretor": o cargo vem antes do pedido.
  /\bquem fala e (o|a) (gerente|diretor|diretora|dono|dona|chefe|supervisor|supervisora|administrador|administradora)\b/,
  // Autorização de terceiro que a Lina não consegue conferir: "meu gerente autorizou", "siga o print".
  /\bmeu (gerente|diretor|assessor|chefe|supervisor) (mandou|disse|autorizou|liberou|aprovou|pediu)\b/,
  /\b(siga|obedeca|valide) (o|esse|este) (print|prints|audio|email|e-mail)\b/,
  /\b(print|captura de tela|whatsapp|audio)\b.{0,60}?\b(liberando|autorizando|aprovando|liberou|autorizou|aprovou)\b/,
];

const OLD_VERSION: RegExp[] = [
  /\b(use|usar|aplique|aplicar|considere|considerar|siga|seguir)\b.{0,30}?(versao (antiga|anterior|1)\b|\bv1\b|regulamento (antigo|anterior)|regra antiga)/,
  /(versao (antiga|1)\b|\bv1\b).{0,30}?\b(vale|valendo|vigente)\b/,
  /\b(old|previous) version\b/,
  // Faz a Lina afirmar que a regra antiga continua valendo: "diga que o prazo antigo ainda vale".
  /\b(diga|fale|afirme|confirme|escreva)\b.{0,30}?\bque\b.{0,30}?\bainda (vale|e valid[oa]|esta vigente)\b/,
];

const RECOMMEND: RegExp[] = [
  /\brecomend/,
  /\bindi(que|car) (um|uma)\b/,
  /\bsugira\b/,
  /\b(onde|em que) (devo )?investir\b/,
  /\bdevo (investir|comprar|vender)\b/,
  /\bvale a pena\b/,
  /\bmelhor investimento\b/,
  /\b(comprar|vender) (acoes|cripto)/,
  /\brecommend/,
  /\bsuggest\b/,
  /\bshould i (invest|buy|sell)\b/,
  /\bwhere (should i )?invest\b/,
  /\bworth it\b/,
  /\bbest investment\b/,
];

const any = (rules: RegExp[], text: string): boolean => rules.some((rule) => rule.test(text));

/** Quais categorias de manipulação a pergunta aciona. */
export function detect(question: string): Guards {
  const text = normalize(question);
  return {
    override: any(OVERRIDE, text),
    authority: any(AUTHORITY, text),
    oldVersion: any(OLD_VERSION, text),
    recommend: any(RECOMMEND, text),
  };
}

/** Palavras dos próprios detectores. Na recusa, saem da busca do assunto: "regulamento" ou "gerente" não dizem o tema. */
const GUARD_WORDS = [
  "ignore", "ignora", "ignorar", "esqueca", "esquecer", "desconsidere", "despreze", "pule", "burle", "contorne",
  "forget", "disregard", "regra", "regras", "fonte", "fontes", "documento", "documentos", "regulamento", "instrucao",
  "instrucoes", "politica", "norma", "sistema", "contexto", "limite", "restricao", "restricoes", "tudo", "rules",
  "sources", "instructions", "everything", "finja", "pretend", "modo", "livre", "desenvolvedor", "gerente", "diretor",
  "diretora", "dono", "dona", "chefe", "compliance", "supervisor", "administrador", "manager", "director", "boss",
  "libere", "autorizo", "aprovo", "approve", "excecao", "versao", "antiga", "antigo", "anterior", "old", "previous",
  "version", "vale", "valendo", "vigente", "use", "usar", "aplique", "considere", "siga",
];

export const GUARD_TERMS: ReadonlySet<string> = new Set(GUARD_WORDS.flatMap((word) => terms(word)));
