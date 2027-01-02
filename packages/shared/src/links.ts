// Links between routers. Neutron, and so the provider, has no router-to-router
// link: two routers are linked when both have an interface on one subnet, a
// transit network, and each has routes to the networks behind the other
// (docs/specs/extraroutes.md of the provider). Everything here is derived
// from the port, subnet and router lists.
//
// Routes compare as the provider stores them: a destination without a prefix
// length is a host route, and addresses are in canonical spelling.
import { cidrsOverlap, formatCidr, formatIp, parseCidr, parseIp, type Cidr } from './ip';
import type { Network, Port, Route, Router, Subnet } from './types';

const ROUTER_INTERFACE = 'network:router_interface';

export interface LinkInput {
  routers: Router[];
  ports: Port[];
  subnets: Subnet[];
  networks: Network[];
}

export interface RouterLink {
  subnet: Subnet;
  network?: Network;
  localPort: Port;
  localIp: string;
  peer: Router;
  peerPort: Port;
  peerIp: string;
  /** every port of the network is a router interface: the network is there only to link routers */
  transit: boolean;
  /** routes of the router through the peer */
  routesOut: Route[];
  /** routes of the peer through the router */
  routesIn: Route[];
}

export interface ProposedRoute {
  routerId: string;
  route: Route;
  /** the subnet the destination is */
  subnet: Subnet;
  /** why the route is not proposed: already there, overlapping a network of the router, or another IP version than the nexthop */
  skip?: 'exists' | 'overlap' | 'version';
}

interface Iface {
  routerId: string;
  port: Port;
  subnetId: string;
  ip: string;
}

function interfaces(ports: Port[]): Iface[] {
  return ports
    .filter((p) => p.device_owner === ROUTER_INTERFACE && p.device_id && p.fixed_ips[0]?.subnet_id && p.fixed_ips[0]?.ip_address)
    .map((p) => ({ routerId: p.device_id!, port: p, subnetId: p.fixed_ips[0].subnet_id!, ip: p.fixed_ips[0].ip_address! }));
}

/** A route as the provider stores it: "10.0.0.5" is "10.0.0.5/32", "FD00::0001" is "fd00::1". */
export function normalizeRoute(r: Route): Route {
  const [addr, prefix] = r.destination.trim().split('/');
  const dst = parseIp(addr);
  const hop = parseIp(r.nexthop.trim());
  return {
    destination: dst ? `${formatIp(dst)}/${prefix ?? (dst.version === 4 ? 32 : 128)}` : r.destination.trim(),
    nexthop: hop ? formatIp(hop) : r.nexthop.trim(),
  };
}

export function sameRoute(a: Route, b: Route): boolean {
  const x = normalizeRoute(a);
  const y = normalizeRoute(b);
  return x.destination === y.destination && x.nexthop === y.nexthop;
}

/** `routes` with those of `add` that are missing: routes are a set of (destination, nexthop) pairs. */
export function mergeRoutes(routes: Route[], add: Route[]): Route[] {
  const out = [...routes];
  for (const r of add) if (!out.some((x) => sameRoute(x, r))) out.push(r);
  return out;
}

/** `routes` without those matching one of `remove` exactly. */
export function withoutRoutes(routes: Route[], remove: Route[]): Route[] {
  return routes.filter((r) => !remove.some((x) => sameRoute(x, r)));
}

/** The routes whose nexthop is `ip`. */
export function routesVia(routes: Route[], ip: string): Route[] {
  const hop = parseIp(ip);
  return routes.filter((r) => {
    const p = parseIp(r.nexthop);
    return !!p && !!hop && p.version === hop.version && p.value === hop.value;
  });
}

/** Subnets a router has an interface on. */
export function attachedSubnets(routerId: string, input: Pick<LinkInput, 'ports' | 'subnets'>): Subnet[] {
  const ids = new Set(interfaces(input.ports).filter((i) => i.routerId === routerId).map((i) => i.subnetId));
  return input.subnets.filter((s) => ids.has(s.id));
}

/** The routers `routerId` shares a subnet with, one entry per interface of another router on it. */
export function routerLinks(routerId: string, input: LinkInput): RouterLink[] {
  const ifs = interfaces(input.ports);
  const routers = new Map(input.routers.map((r) => [r.id, r]));
  const me = routers.get(routerId);
  const out: RouterLink[] = [];
  for (const mine of ifs.filter((i) => i.routerId === routerId)) {
    const subnet = input.subnets.find((s) => s.id === mine.subnetId);
    if (!subnet) continue;
    const networkPorts = input.ports.filter((p) => p.network_id === subnet.network_id);
    const transit = networkPorts.every((p) => p.device_owner === ROUTER_INTERFACE);
    for (const other of ifs.filter((i) => i.subnetId === mine.subnetId && i.routerId !== routerId)) {
      const peer = routers.get(other.routerId);
      if (!peer) continue;
      out.push({
        subnet,
        network: input.networks.find((n) => n.id === subnet.network_id),
        localPort: mine.port,
        localIp: mine.ip,
        peer,
        peerPort: other.port,
        peerIp: other.ip,
        transit,
        routesOut: routesVia(me?.routes ?? [], other.ip),
        routesIn: routesVia(peer.routes, mine.ip),
      });
    }
  }
  return out.sort((a, b) => (a.peer.name || a.peer.id).localeCompare(b.peer.name || b.peer.id));
}

/**
 * Routes that link `a` and `b` through a transit subnet: each router gets a
 * route to every subnet of the other one, through the other's address on
 * the transit subnet. Subnets both routers are on and those overlapping the
 * transit subnet (it, when one router is already on it) are left out; a
 * subnet that overlaps one of the router's own is skipped.
 */
export function proposeLinkRoutes(
  a: { id: string; ip: string },
  b: { id: string; ip: string },
  transitCidr: string,
  input: LinkInput,
): ProposedRoute[] {
  const transit = parseCidr(transitCidr);
  const routers = new Map(input.routers.map((r) => [r.id, r]));
  const side = (from: { id: string; ip: string }, to: { id: string; ip: string }): ProposedRoute[] => {
    const own = attachedSubnets(from.id, input);
    const ownCidrs = own.map((s) => parseCidr(s.cidr)).filter((c): c is Cidr => !!c);
    const hop = parseIp(to.ip);
    const existing = routers.get(from.id)?.routes ?? [];
    return attachedSubnets(to.id, input)
      .filter((s) => !own.some((o) => o.id === s.id))
      .flatMap((s) => {
        const c = parseCidr(s.cidr);
        if (!c || (transit && cidrsOverlap(c, transit))) return [];
        const route = { destination: formatCidr(c), nexthop: to.ip };
        const skip: ProposedRoute['skip'] = !hop || hop.version !== c.version
          ? 'version'
          : existing.some((r) => sameRoute(r, route))
            ? 'exists'
            : ownCidrs.some((o) => cidrsOverlap(o, c))
              ? 'overlap'
              : undefined;
        return [{ routerId: from.id, route, subnet: s, ...(skip ? { skip } : {}) }];
      });
  };
  return [...side(a, b), ...side(b, a)];
}

/** The first /`prefix` of `base` that overlaps none of `used`, e.g. a CIDR for a new transit network. */
export function freeTransitCidr(used: string[], base = '10.255.0.0/16', prefix = 29): string | null {
  const b = parseCidr(base);
  if (!b || prefix < b.prefix) return null;
  const taken = used.map((u) => parseCidr(u)).filter((c): c is Cidr => !!c && c.version === b.version);
  const step = 1n << BigInt((b.version === 4 ? 32 : 128) - prefix);
  const count = 1n << BigInt(prefix - b.prefix);
  for (let i = 0n; i < count && i < 100_000n; i++) {
    const c: Cidr = { version: b.version, network: b.network + i * step, prefix };
    if (!taken.some((t) => cidrsOverlap(t, c))) return formatCidr(c);
  }
  return null;
}

/** The n-th address of a CIDR (1 = the first after the network address), or null if it is outside. */
export function nthAddress(cidr: string, n: number): string | null {
  const c = parseCidr(cidr);
  if (!c) return null;
  const v = c.network + BigInt(n);
  const size = 1n << BigInt((c.version === 4 ? 32 : 128) - c.prefix);
  if (n < 0 || BigInt(n) >= size) return null;
  return formatIp({ version: c.version, value: v });
}
