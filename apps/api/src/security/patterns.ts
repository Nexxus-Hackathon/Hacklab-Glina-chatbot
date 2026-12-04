/**
 * PADRÕES SUSPEITOS. Só detecta e registra: nada aqui recusa o pedido. A API não monta SQL com texto do pedido (o
 * banco usa consulta parametrizada, items.store.ts) e o motor de respostas não executa nada do que lê, então o pedido
 * segue normal e o registro serve para ver quem está testando a porta.
 *
 * Os padrões foram escolhidos para não pegar pergunta normal em português (o teste passa o gabarito inteiro por eles).
 */
export type SuspiciousPattern = "sql-injection" | "path-traversal" | "scan-path";

const SQL: RegExp[] = [
  /'\s*(?:or|and)\s+(?:'[^']*'|\d+|\w+)\s*(?:=|like)\s*(?:'[^']*'?|\d+|\w+)/i, // ' OR 1=1, ' or 'a'='a
  /\bor\s+1\s*=\s*1\b/i,
  /\bunion\b(?:\s|\/\*.*?\*\/)+(?:all\s+)?select\b/i,
  /;\s*(?:drop|delete|insert|update|alter|truncate|create)\s+(?:table|from|into|database|\w+\s+set)\b/i,
  /'\s*;?\s*(?:--|#)/, // fecha a aspa e comenta o resto
  /\b(?:pg_sleep|sleep|benchmark|waitfor\s+delay)\s*\(/i,
  /\binformation_schema\b|\bpg_catalog\b|\bsqlite_master\b/i,
];

const TRAVERSAL: RegExp[] = [/(?:^|[/\\])\.\.(?:[/\\]|$)/, /\/etc\/(?:passwd|shadow)\b/i, /\bwin\.ini\b|c:\\windows\\/i];

/** Caminhos que robôs de varredura procuram. Nenhum existe nesta API. */
const SCAN: RegExp[] = [
  /(?:^|\/)\.(?:env|git|svn|hg|htaccess|htpasswd|aws|ssh|ds_store|vscode|idea)(?:[\/.]|$)/i,
  /(?:^|\/)(?:wp-(?:login|admin|content|includes|config)|xmlrpc)(?:[\/.]|$)/i,
  /(?:^|\/)(?:admin|administrator|phpmyadmin|pma|cgi-bin|actuator|server-status|console|manager)(?:\/|$)/i,
  /\.(?:php|asp|aspx|jsp|cgi|bak|sql)(?:\/|$)/i,
];

/** Desfaz a codificação de URL (até duas vezes, porque varredura usa %252e). Texto com % torto fica como está. */
function decoded(text: string): string {
  let current = text;
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(current.replace(/\+/g, " "));
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

/** Padrões achados num texto do pedido (corpo ou pergunta): injeção de SQL e path traversal. */
export function suspiciousInText(text: string): SuspiciousPattern[] {
  const found: SuspiciousPattern[] = [];
  if (SQL.some((re) => re.test(text))) found.push("sql-injection");
  if (TRAVERSAL.some((re) => re.test(text))) found.push("path-traversal");
  return found;
}

/** Padrões achados na URL (caminho e query): os do texto e os caminhos de varredura, que só fazem sentido no caminho. */
export function suspiciousInUrl(url: string): SuspiciousPattern[] {
  const plain = decoded(url);
  const [path = ""] = plain.split("?");
  const found = new Set(suspiciousInText(plain));
  if (/%2e%2e|%252e/i.test(url)) found.add("path-traversal");
  if (SCAN.some((re) => re.test(path))) found.add("scan-path");
  return [...found];
}

/** Os textos de um corpo JSON, até uma profundidade e um total de caracteres: corpo enorme não custa caro aqui. */
export function textsOf(body: unknown, maxChars = 5000, depth = 3): string[] {
  const out: string[] = [];
  let used = 0;
  const walk = (value: unknown, level: number): void => {
    // áudio (o corpo de /voice/transcribe) não tem texto para olhar
    if (used >= maxChars || Buffer.isBuffer(value)) return;
    if (typeof value === "string") {
      const text = value.slice(0, maxChars - used);
      used += text.length;
      out.push(text);
    } else if (level < depth && Array.isArray(value)) {
      for (const item of value) walk(item, level + 1);
    } else if (level < depth && value !== null && typeof value === "object") {
      for (const item of Object.values(value)) walk(item, level + 1);
    }
  };
  walk(body, 0);
  return out;
}

/** Padrões achados em qualquer texto do corpo. */
export function suspiciousInBody(body: unknown): SuspiciousPattern[] {
  const found = new Set<SuspiciousPattern>();
  for (const text of textsOf(body)) for (const pattern of suspiciousInText(text)) found.add(pattern);
  return [...found];
}
