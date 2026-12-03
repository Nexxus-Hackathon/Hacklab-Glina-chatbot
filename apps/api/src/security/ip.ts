import { isIPv4, isIPv6 } from "node:net";

/**
 * IP TRUNCADO. O que vai para o log nunca é o IP inteiro: IPv4 vira a rede /24 e IPv6 a rede /48. Dá para ver que
 * vários pedidos vêm do mesmo lugar sem guardar quem é a pessoa. IPv4 escrito como IPv6 (::ffff:203.0.113.7) conta
 * como IPv4. O que não é IP (como "unknown") vira "unknown".
 */
export function truncateIp(ip: string | undefined): string {
  const raw = (ip ?? "").trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(raw);
  const v4 = mapped?.[1] ?? raw;
  if (isIPv4(v4)) {
    const [a, b, c] = v4.split(".");
    return `${a}.${b}.${c}.0/24`;
  }
  const v6 = raw.split("%")[0] ?? "";
  if (isIPv6(v6)) return `${expandV6(v6).slice(0, 3).join(":")}::/48`;
  return "unknown";
}

/** Os 8 grupos de um IPv6 válido, sem zeros à esquerda ("2001:db8::1" → ["2001", "db8", "0", ...]). */
function expandV6(ip: string): string[] {
  // a parte IPv4 no fim (::1.2.3.4) não chega aos 3 primeiros grupos, mas conta no total
  const withoutV4 = ip.replace(/(\d{1,3}(?:\.\d{1,3}){3})$/, "0:0");
  const [head = "", tail] = withoutV4.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const middle = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...middle, ...right].map((group) => (Number.parseInt(group, 16) || 0).toString(16));
}
