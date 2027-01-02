// IPv4/IPv6 address and CIDR helpers (no dependencies, browser and node).
// IPv6 addresses are formatted as in RFC 5952: the longest run of zero groups
// becomes "::".

export type IpVersion = 4 | 6;

export interface Ip {
  version: IpVersion;
  value: bigint;
}

export interface Cidr {
  version: IpVersion;
  network: bigint;
  prefix: number;
}

const BITS: Record<IpVersion, number> = { 4: 32, 6: 128 };

function parseIpv4(s: string): bigint | null {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  let v = 0n;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    v = (v << 8n) | BigInt(n);
  }
  return v;
}

function parseIpv6(s: string): bigint | null {
  if (!/^[0-9a-fA-F:.]+$/.test(s)) return null;
  const dbl = s.split('::');
  if (dbl.length > 2) return null;
  const toGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    const items = part.split(':');
    for (let i = 0; i < items.length; i++) {
      const g = items[i];
      if (i === items.length - 1 && g.includes('.')) {
        const v4 = parseIpv4(g);
        if (v4 === null) return null;
        out.push(Number(v4 >> 16n), Number(v4 & 0xffffn));
        continue;
      }
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = toGroups(dbl[0]);
  const tail = dbl.length === 2 ? toGroups(dbl[1]) : [];
  if (head === null || tail === null) return null;
  let groups: number[];
  if (dbl.length === 2) {
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return null;
    groups = [...head, ...new Array<number>(fill).fill(0), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(g), 0n);
}

export function parseIp(s: string | null | undefined): Ip | null {
  if (!s) return null;
  const t = s.trim();
  if (t.includes(':')) {
    const v = parseIpv6(t);
    return v === null ? null : { version: 6, value: v };
  }
  const v = parseIpv4(t);
  return v === null ? null : { version: 4, value: v };
}

export function formatIp(ip: Ip): string {
  if (ip.version === 4) {
    const v = ip.value;
    return [24n, 16n, 8n, 0n].map((s) => String((v >> s) & 0xffn)).join('.');
  }
  const groups: number[] = [];
  for (let i = 7; i >= 0; i--) groups.push(Number((ip.value >> BigInt(i * 16)) & 0xffffn));
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > bestLen && j - i > 1) {
      bestStart = i;
      bestLen = j - i;
    }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestStart < 0) return hex.join(':');
  const left = hex.slice(0, bestStart).join(':');
  const right = hex.slice(bestStart + bestLen).join(':');
  return `${left}::${right}`;
}

export function isValidIp(s: string | null | undefined, version?: IpVersion): boolean {
  const ip = parseIp(s);
  return ip !== null && (version === undefined || ip.version === version);
}

export function parseCidr(s: string | null | undefined): Cidr | null {
  if (!s) return null;
  const [addr, pfx, ...rest] = s.trim().split('/');
  if (rest.length || pfx === undefined || !/^\d{1,3}$/.test(pfx)) return null;
  const ip = parseIp(addr);
  if (!ip) return null;
  const prefix = Number(pfx);
  const bits = BITS[ip.version];
  if (prefix > bits) return null;
  const hostBits = BigInt(bits - prefix);
  const network = (ip.value >> hostBits) << hostBits;
  return { version: ip.version, network, prefix };
}

export function isValidCidr(s: string | null | undefined, version?: IpVersion): boolean {
  const c = parseCidr(s);
  return c !== null && (version === undefined || c.version === version);
}

export function formatCidr(c: Cidr): string {
  return `${formatIp({ version: c.version, value: c.network })}/${c.prefix}`;
}

/** Number of addresses in the CIDR. */
export function cidrSize(c: Cidr): bigint {
  return 1n << BigInt(BITS[c.version] - c.prefix);
}

export function cidrLast(c: Cidr): bigint {
  return c.network + cidrSize(c) - 1n;
}

export function cidrContains(c: Cidr, ip: Ip | string | null | undefined): boolean {
  const p = typeof ip === 'string' || ip == null ? parseIp(ip as string) : ip;
  if (!p || p.version !== c.version) return false;
  return p.value >= c.network && p.value <= cidrLast(c);
}

/** Whether two CIDRs share an address (one contains the other). */
export function cidrsOverlap(a: Cidr, b: Cidr): boolean {
  return a.version === b.version && a.network <= cidrLast(b) && b.network <= cidrLast(a);
}

/**
 * Allocation pool as ovirt-provider-ovn reports it: from the third address
 * of the CIDR (net[2]) to its last (net[-1]); null for CIDRs of 2 addresses
 * or less.
 */
export function allocationPool(c: Cidr): { start: string; end: string } | null {
  if (cidrSize(c) <= 2n) return null;
  return {
    start: formatIp({ version: c.version, value: c.network + 2n }),
    end: formatIp({ version: c.version, value: cidrLast(c) }),
  };
}

/** Usable host addresses (pool size) for the usage bars of the UI. */
export function usableAddresses(c: Cidr): bigint {
  const size = cidrSize(c);
  return size > 2n ? size - 2n : 0n;
}

/** First free address of the allocation pool that is not in `used`. */
export function nextFreeIp(c: Cidr, used: Iterable<string>): string | null {
  const taken = new Set<bigint>();
  for (const u of used) {
    const p = parseIp(u);
    if (p && p.version === c.version) taken.add(p.value);
  }
  const last = cidrLast(c);
  for (let v = c.network + 2n; v <= last; v++) {
    if (!taken.has(v)) return formatIp({ version: c.version, value: v });
    if (v - c.network > 1_000_000n) break;
  }
  return null;
}

export function compareIp(a: string, b: string): number {
  const pa = parseIp(a);
  const pb = parseIp(b);
  if (!pa || !pb) return String(a).localeCompare(String(b));
  if (pa.version !== pb.version) return pa.version - pb.version;
  return pa.value < pb.value ? -1 : pa.value > pb.value ? 1 : 0;
}

/** An address in canonical form, so that 10.0.0.01-like spellings and IPv6 compress compare equal. */
export function ipKey(s: string): string {
  const p = parseIp(s.trim());
  return p ? formatIp(p) : s.trim();
}

/**
 * The addresses of a port in the order of fixed_ips: one or several, all from
 * the network's subnet. The first one is the one the VM gets by DHCP.
 */
export function portIps(p: { fixed_ips: { ip_address?: string | null }[] }): string[] {
  return p.fixed_ips.map((f) => f.ip_address ?? '').filter(Boolean);
}

/** The IPv4 addresses of a port: those a floating IP can be associated with. */
export function portIpv4s(p: { fixed_ips: { ip_address?: string | null }[] }): string[] {
  return portIps(p).filter((ip) => parseIp(ip)?.version === 4);
}

export function isValidMac(s: string | null | undefined): boolean {
  return !!s && /^([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$/.test(s.trim());
}
