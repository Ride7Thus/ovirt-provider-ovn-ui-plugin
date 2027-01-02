// Networking API (Neutron v2.0 subset) with the semantics of ovirt-provider-ovn.
//
// Router quirks of the provider: an update without admin_state_up enables the
// router; external_gateway_info {} or null removes the gateway (1.3.1), as does
// removing the gateway port; "routes" never lists the default route the provider
// adds via the gateway, and a default route cannot go with a gateway; a
// gateway without address gets the first free one (the same network again
// keeps the current address). An interface used by floating IPs or routing
// load balancer members to another subnet cannot be removed. A subnet is
// connected by subnet_id to one router, its gateway router; other routers join
// it by port_id (a transit network), one port per router and subnet. Removing
// an interface deletes its port, also one the user made and added by port_id.
//
// Provider 1.3.1: a port has status (ACTIVE when enabled and bound) apart from
// admin_state_up; ports created before their network's subnet get an address
// when it is created; any spelling of "default" is a reserved group name.
//
// Several fixed IPs per port (docs/specs/multiple_fixed_ips.md of the provider):
// all from the network's subnet, missing addresses are the lowest free ones;
// duplicates, several on a dhcpv6-stateless subnet or a router port, and
// attaching such a port to a router answer 400. A floating IP goes on one IPv4
// address of the port (fixed_ip_address, required with several), one per
// address, and a port update that drops that address answers 400 as in Neutron.
//
// Routes (provider 1.6.0, docs/specs/extraroutes.md of the provider): a set of
// (destination, nexthop) pairs, so one destination may have several nexthops
// (ECMP); stored normalized (a destination without prefix is a host route,
// addresses in canonical spelling); a destination and nexthop of different IP
// versions answer 400. add_extraroutes adds the missing pairs and
// remove_extraroutes removes exact matches, both answering the router; the
// scenario "provider-1.5" does not list extraroute-atomic and answers them 404.
//
// OVN metadata service (provider 1.3.0): a network with ovn_metadata_enabled
// has a hidden metadata port whose IP is taken: a port or VIP asking for it
// gets "already in use" / "already allocated", as from the provider.
//
// Ports of a load balancer (VIP, health check): an update that changes their
// fixed_ips or MAC answers 409, as from the provider; the other attributes,
// the DNS name of the VIP included, can be changed.
//
// Service proxy (provider 1.6.0): ovn_service_proxy_enabled is kept and
// refused with a physical network, as by the provider; its port is not
// modeled, so ovn_service_proxy_ip and ovn_service_proxy_port stay null.
import {
  allocationPool,
  cidrContains,
  cidrLast,
  dnsAssignment,
  dnsDomainError,
  dnsNameError,
  DNS_EXTENSION,
  formatIp,
  ipKey,
  isValidMac,
  mergeRoutes,
  nextFreeIp,
  normalizeRoute,
  parseCidr,
  parseIp,
  sameRoute,
  withoutRoutes,
  type FloatingIp,
  type Network,
  type Port,
  type Router,
  type SecurityGroup,
  type SecurityGroupRule,
  type Subnet,
} from '@ovn-ui/shared';
import { DEFAULT_SG_NAME, HttpError, TENANT_ID, get, portStatus, type PortRec, type Session } from './state';

export interface Req {
  params: Record<string, string>;
  query: Record<string, string>;
  body: any;  
}
export interface Res {
  status: number;
  body?: unknown;
}
export type Handler = (s: Session, r: Req) => Res;

const DHCP_MTU = 1442;
const URL_FILTER_EXCEPTIONS = new Set(['limit', 'page_reverse', 'next', 'previous', 'fields']);

/** GET collection filtering: exact match on the attribute, booleans case-insensitively. */
export function filterItems<T extends object>(items: T[], query: Record<string, string>): T[] {
  const keys = Object.keys(query).filter((k) => !URL_FILTER_EXCEPTIONS.has(k));
  return items.filter((it) =>
    keys.every((k) => {
      if (!(k in it)) return false;
      const v = (it as Record<string, unknown>)[k];
      if (typeof v === 'boolean') return String(v) === String(query[k]).toLowerCase();
      return String(v) === query[k];
    }),
  );
}

function subnetOfNetwork(s: Session, networkId: string): Subnet | undefined {
  return [...s.subnets.values()].find((x) => x.network_id === networkId);
}

function usedIps(s: Session, networkId: string): string[] {
  const ips: string[] = [];
  for (const p of s.ports.values()) {
    if (p.network_id !== networkId) continue;
    for (const f of p.fixed_ips) if (f.ip_address) ips.push(f.ip_address);
  }
  const sub = subnetOfNetwork(s, networkId);
  if (sub?.gateway_ip) ips.push(sub.gateway_ip);
  const meta = s.metadataIps.get(networkId);
  if (meta) ips.push(meta);
  return ips;
}

/**
 * The metadata port of a network: exists while ovn_metadata_enabled is on, the
 * network has an IPv4 subnet and no physical network. Its IP is the first free
 * host address, not the gateway and not the first host address (OVN keeps it;
 * not for /30 and smaller), and is kept while it stays valid.
 */
export function syncMetadata(s: Session, networkId: string) {
  const net = s.networks.get(networkId);
  const sub = subnetOfNetwork(s, networkId);
  const cidr = sub ? parseCidr(sub.cidr) : null;
  if (!net?.ovn_metadata_enabled || net['provider:network_type'] || !cidr || cidr.version !== 4) {
    s.metadataIps.delete(networkId);
    return;
  }
  const current = s.metadataIps.get(networkId);
  if (current && cidrContains(cidr, current) && current !== sub!.gateway_ip) return;
  s.metadataIps.delete(networkId);
  const used = new Set(usedIps(s, networkId));
  const first = cidr.prefix < 30 ? cidr.network + 2n : cidr.network + 1n;
  for (let v = first; v < cidrLast(cidr); v++) {
    const ip = formatIp({ version: 4, value: v });
    if (!used.has(ip)) {
      s.metadataIps.set(networkId, ip);
      return;
    }
  }
  throw new HttpError(409, `No free IP address for the metadata port of network ${networkId}`);
}

function allocateIp(s: Session, networkId: string, requested?: string): { ip: string; subnet: Subnet } | null {
  const sub = subnetOfNetwork(s, networkId);
  if (!sub) {
    if (requested) throw new HttpError(400, `Network ${networkId} has no subnet, a fixed IP cannot be assigned`);
    return null;
  }
  const cidr = parseCidr(sub.cidr)!;
  if (requested) {
    if (!cidrContains(cidr, requested)) throw new HttpError(400, `IP address ${requested} is not in subnet ${sub.cidr}`);
    if (usedIps(s, networkId).includes(requested)) throw new HttpError(400, `The ip ${requested} specified is already in use on network ${networkId}`);
    return { ip: requested, subnet: sub };
  }
  const ip = nextFreeIp(cidr, usedIps(s, networkId));
  if (!ip) throw new HttpError(409, `No more IP addresses available on subnet ${sub.id}`);
  return { ip, subnet: sub };
}

type FixedIpEntry = { ip_address?: string | null; subnet_id?: string | null };

/**
 * The addresses of the fixed_ips entries of a port, in their order. None or one
 * entry behave as before; with several, the given addresses are checked and the
 * missing ones are the lowest free addresses, all from the network's subnet.
 * The port being updated has its addresses removed by the caller, so they are
 * free for it.
 */
function portAddresses(s: Session, networkId: string, entries: FixedIpEntry[]): { ip_address: string; subnet_id: string }[] {
  const sub = subnetOfNetwork(s, networkId);
  for (const e of entries) {
    if (e.subnet_id && e.subnet_id !== sub?.id) throw new HttpError(400, `Subnet ${e.subnet_id} is not the subnet of network ${networkId}`);
    if (e.ip_address && !parseIp(e.ip_address)) throw new HttpError(400, `Invalid IP address: ${e.ip_address}`);
  }
  const seen = new Set<string>();
  for (const e of entries) {
    if (!e.ip_address) continue;
    if (seen.has(ipKey(e.ip_address))) throw new HttpError(400, `Duplicate IP address ${e.ip_address} in fixed_ips`);
    seen.add(ipKey(e.ip_address));
  }
  if (entries.length <= 1) {
    const alloc = allocateIp(s, networkId, entries[0]?.ip_address ?? undefined);
    return alloc ? [{ ip_address: alloc.ip, subnet_id: alloc.subnet.id }] : [];
  }
  if (!sub) throw new HttpError(400, `Network ${networkId} has no subnet, a fixed IP cannot be assigned`);
  if (sub.ipv6_address_mode === 'dhcpv6-stateless') {
    throw new HttpError(400, `A port on subnet ${sub.id} can have only one fixed IP as the subnet is configured for automatic addresses`);
  }
  const cidr = parseCidr(sub.cidr)!;
  const used = new Set(usedIps(s, networkId).map(ipKey));
  for (const e of entries) {
    if (!e.ip_address) continue;
    if (!cidrContains(cidr, e.ip_address)) throw new HttpError(400, `${e.ip_address} is not a valid IP address for subnet ${sub.id} (${sub.cidr})`);
    if (used.has(ipKey(e.ip_address))) throw new HttpError(400, `The ip ${e.ip_address} specified is already in use on network ${networkId}`);
  }
  const picked = entries.filter((e) => e.ip_address).map((e) => ipKey(e.ip_address!));
  return entries.map((e) => {
    if (e.ip_address) return { ip_address: ipKey(e.ip_address), subnet_id: sub.id };
    const ip = nextFreeIp(cidr, [...used, ...picked]);
    if (!ip) throw new HttpError(409, `No more IP addresses available on subnet ${sub.id}`);
    picked.push(ip);
    return { ip_address: ip, subnet_id: sub.id };
  });
}

function newPort(s: Session, fields: Partial<PortRec> & { network_id: string }): PortRec {
  get(s.networks, fields.network_id, 'Network');
  const p: PortRec = {
    id: s.uuid(),
    name: '',
    tenant_id: TENANT_ID,
    mac_address: s.mac(),
    admin_state_up: true,
    fixed_ips: [],
    port_security_enabled: false,
    security_groups: [],
    ...fields,
  };
  s.ports.set(p.id, p);
  return p;
}

function routerPorts(s: Session, routerId: string): PortRec[] {
  return [...s.ports.values()].filter((p) => p.device_id === routerId && p.device_owner === 'network:router_interface');
}

function gatewayPort(s: Session, routerId: string): PortRec | undefined {
  return [...s.ports.values()].find((p) => p.device_id === routerId && p.device_owner === 'network:router_gateway');
}

/**
 * The router a subnet was connected to by subnet_id: the provider records it
 * as the subnet's gateway router. Other routers may have ports on the subnet
 * (a transit network), added by port_id.
 */
function gatewayRouterOfSubnet(s: Session, subnetId: string): Router | undefined {
  const p = [...s.ports.values()].find((x) => x.internal && x.device_owner === 'network:router_interface' && x.fixed_ips.some((f) => f.subnet_id === subnetId));
  return p ? s.routers.get(p.device_id ?? '') : undefined;
}

function routerHasPortOn(s: Session, routerId: string, subnetId: string): boolean {
  return routerPorts(s, routerId).some((p) => p.fixed_ips.some((f) => f.subnet_id === subnetId));
}

function routerOfSubnet(s: Session, subnetId: string): Router | undefined {
  for (const p of s.ports.values()) {
    if (p.device_owner === 'network:router_interface' && p.fixed_ips.some((f) => f.subnet_id === subnetId)) {
      return s.routers.get(p.device_id ?? '');
    }
  }
  return undefined;
}

function fipsOfRouter(s: Session, routerId: string): FloatingIp[] {
  return [...s.floatingips.values()].filter((f) => f.router_id === routerId);
}

/** Any spelling of "default" is reserved for the default group (provider 1.3.1), also in a PUT of that group. */
function reservedSgName(name: unknown) {
  if (typeof name === 'string' && name.replace(/[\s_.-]/g, '').toLowerCase() === 'default') {
    throw new HttpError(409, `The name '${name}' is reserved for the default security group`);
  }
}

/** The default group exists from the first read of security groups or the first port that needs it. */
function ensureDefaultSg(s: Session): SecurityGroup {
  const existing = [...s.securityGroups.values()].find((g) => g.name === DEFAULT_SG_NAME);
  if (existing) return existing;
  return createSg(s, DEFAULT_SG_NAME, 'Default security group');
}

export function createSg(s: Session, name: string, description: string): SecurityGroup {
  const ts = s.now();
  const g: SecurityGroup = {
    id: s.uuid(),
    name,
    description,
    tenant_id: TENANT_ID,
    project_id: TENANT_ID,
    revision_number: 1,
    created_at: ts,
    updated_at: ts,
    tags: [],
    security_group_rules: [],
  };
  s.securityGroups.set(g.id, g);
  for (const ethertype of ['IPv4', 'IPv6'] as const) addRule(s, { security_group_id: g.id, direction: 'egress', ethertype });
  return g;
}

function sgWithRules(s: Session, g: SecurityGroup): SecurityGroup {
  return { ...g, security_group_rules: [...s.sgRules.values()].filter((r) => r.security_group_id === g.id) };
}

const PROTOCOLS = new Set(['tcp', 'udp', 'icmp', 'icmpv6', 'ipv6-icmp', 'sctp', 'ah', 'esp', 'gre', 'igmp', 'ipip', 'udplite', 'vrrp', 'ospf', 'pgm', 'rsvp', 'dccp', 'egp', 'encap', 'ipv6-encap', 'ipv6-frag', 'ipv6-nonxt', 'ipv6-opts', 'ipv6-route']);

 
export function addRule(s: Session, b: any): SecurityGroupRule {
  const g = s.securityGroups.get(b.security_group_id);
  if (!g) throw new HttpError(404, `Security group ${b.security_group_id} does not exist`);
  const ethertype = b.ethertype ?? 'IPv4';
  if (b.remote_ip_prefix) {
    const c = parseCidr(b.remote_ip_prefix);
    if (!c) throw new HttpError(400, `Invalid remote_ip_prefix ${b.remote_ip_prefix}`);
    if ((c.version === 4) !== (ethertype === 'IPv4')) {
      throw new HttpError(400, `Conflicting value ethertype ${ethertype} for CIDR ${b.remote_ip_prefix}`);
    }
  }
  if (b.remote_group_id && !s.securityGroups.has(b.remote_group_id)) {
    throw new HttpError(404, `Security group ${b.remote_group_id} does not exist`);
  }
  let protocol: string | null = b.protocol ?? null;
  if (protocol !== null) {
    protocol = String(protocol).toLowerCase();
    const n = Number(protocol);
    if (!PROTOCOLS.has(protocol) && !(Number.isInteger(n) && n >= 0 && n <= 255)) {
      throw new HttpError(400, `Protocol ${b.protocol} is not supported`);
    }
  }
  const min = b.port_range_min ?? null;
  const max = b.port_range_max ?? null;
  if (min !== null && max !== null && protocol !== 'icmp' && min > max) {
    throw new HttpError(400, 'port_range_min must be less than or equal to port_range_max');
  }
  if ((min !== null || max !== null) && protocol === null) {
    throw new HttpError(400, 'A protocol is required when a port range is given');
  }
  const r: SecurityGroupRule = {
    id: s.uuid(),
    direction: b.direction,
    security_group_id: g.id,
    description: b.description ?? '',
    ethertype,
    protocol,
    port_range_min: min,
    port_range_max: max,
    remote_ip_prefix: b.remote_ip_prefix ?? null,
    remote_group_id: b.remote_group_id ?? null,
  };
  s.sgRules.set(r.id, r);
  g.revision_number += 1;
  g.updated_at = s.now();
  return r;
}

function fipView(s: Session, f: FloatingIp): FloatingIp {
  if (!f.port_id) return { ...f, port_details: {} };
  const p = s.ports.get(f.port_id);
  if (!p) return f;
  return {
    ...f,
    port_details: {
      name: p.name,
      network_id: p.network_id,
      mac_address: p.mac_address ?? null,
      admin_state_up: p.admin_state_up,
      device_id: p.device_id ?? null,
      device_owner: p.device_owner ?? null,
      status: portStatus(p),
    },
  };
}

/**
 * With dns-integration (provider option ovn-dns-enabled) a port shows
 * dns_name ('' for none) and dns_assignment; without it neither.
 */
function portView(p: PortRec, s: Session): Port {
  const { internal: _internal, up: _up, dns_name: dnsName, dns_assignment: _assignment, ...rest } = p;
  const router = p.device_owner === 'network:router_interface' || p.device_owner === 'network:router_gateway';
  const dns = s.dnsEnabled
    ? {
        dns_name: dnsName ?? '',
        dns_assignment: dnsAssignment(
          dnsName ?? '',
          s.networks.get(p.network_id)?.dns_domain ?? '',
          p.fixed_ips.map((f) => f.ip_address).filter((ip): ip is string => !!ip),
        ),
      }
    : {};
  return { ...rest, ...(router ? { mac_address: 'router' } : {}), description: p.description ?? '', status: portStatus(p), ...dns };
}

/** dns_domain or dns_name of a request as the provider takes it: undefined while dns-integration is off or when left out. */
function dnsValue(s: Session, b: Record<string, unknown>, key: 'dns_domain' | 'dns_name'): string | undefined {
  if (!s.dnsEnabled || !(key in b)) return undefined;
  const v = b[key] ?? '';
  if (typeof v !== 'string') throw new HttpError(400, `Invalid input for ${key}. Reason: '${String(v)}' is not a valid string.`);
  return v.toLowerCase();
}

function validDnsDomain(s: Session, b: Record<string, unknown>): string | undefined {
  const v = dnsValue(s, b, 'dns_domain');
  const reason = v !== undefined ? dnsDomainError(v) : undefined;
  if (reason) throw new HttpError(400, `Invalid input for dns_domain. Reason: ${reason}.`);
  return v;
}

function validDnsName(s: Session, b: Record<string, unknown>, networkId: string): string | undefined {
  const v = dnsValue(s, b, 'dns_name');
  const reason = v !== undefined ? dnsNameError(v, s.networks.get(networkId)?.dns_domain ?? '') : undefined;
  if (reason) throw new HttpError(400, `Invalid input for dns_name. Reason: ${reason}.`);
  return v;
}

function validateProvider(b: Record<string, unknown>) {
  const type = b['provider:network_type'];
  const phys = b['provider:physical_network'];
  const seg = b['provider:segmentation_id'];
  if (type === undefined) {
    if (phys !== undefined || seg !== undefined) {
      throw new HttpError(400, 'provider:physical_network and provider:segmentation_id need provider:network_type');
    }
    return;
  }
  if (!phys) throw new HttpError(400, `provider:physical_network is required for network type ${type}`);
  if (type === 'flat' && seg !== undefined) throw new HttpError(400, 'provider:segmentation_id is not allowed for flat networks');
  if (type === 'vlan' && seg === undefined) throw new HttpError(400, 'provider:segmentation_id is required for vlan networks');
  if (type === 'vlan' && (Number(seg) < 0 || Number(seg) > 4094)) throw new HttpError(400, 'provider:segmentation_id must be between 0 and 4094');
}

 
/** A PUT replaces the physical network; ovn_metadata_enabled left out is kept (create: false, the default config). */
function applyNetwork(net: Network, b: any, label = net.id) {
  if ((b.ovn_metadata_enabled ?? net.ovn_metadata_enabled) && b['provider:physical_network']) {
    throw new HttpError(400, `Network ${label} has a physical network (provider:physical_network): the OVN metadata service is not available on it`);
  }
  if ((b.ovn_service_proxy_enabled ?? net.ovn_service_proxy_enabled) && b['provider:physical_network']) {
    throw new HttpError(400, `Network ${label} has a physical network (provider:physical_network): the service proxy is not available on it`);
  }
  if (b.admin_state_up === false) throw new HttpError(400, 'admin_state_up false is not supported for networks: an OVN logical switch can not be disabled');
  if (b.name !== undefined) net.name = b.name;
  if (b.description !== undefined) net.description = b.description;
  if (b['router:external'] !== undefined) net['router:external'] = b['router:external'];
  if (b.mtu !== undefined) net.mtu = b.mtu;
  if (b.port_security_enabled !== undefined) net.port_security_enabled = b.port_security_enabled;
  if (b.ovn_metadata_enabled !== undefined) net.ovn_metadata_enabled = b.ovn_metadata_enabled;
  if (b.ovn_service_proxy_enabled !== undefined) net.ovn_service_proxy_enabled = b.ovn_service_proxy_enabled;
  delete net['provider:network_type'];
  delete net['provider:physical_network'];
  delete net['provider:segmentation_id'];
  if (b['provider:network_type']) {
    net['provider:network_type'] = b['provider:network_type'];
    net['provider:physical_network'] = b['provider:physical_network'];
    if (b['provider:network_type'] === 'vlan') net['provider:segmentation_id'] = b['provider:segmentation_id'];
  }
}

/** A physical network has a localnet port (listed by GET /ports: no owner, MAC "unknown", enabled, status DOWN). */
function syncLocalnet(s: Session, net: Network) {
  const existing = [...s.ports.values()].find((p) => p.network_id === net.id && p.name === 'localnet_port');
  if (net['provider:network_type'] && !existing) {
    const id = s.uuid();
    s.ports.set(id, {
      id,
      name: 'localnet_port',
      network_id: net.id,
      tenant_id: TENANT_ID,
      mac_address: 'unknown',
      admin_state_up: true,
      fixed_ips: [],
      port_security_enabled: false,
      security_groups: [],
      internal: true,
    });
  }
  if (!net['provider:network_type'] && existing) s.ports.delete(existing.id);
}

export const networkHandlers: Record<string, Handler> = {
  listVersions: () => ({
    status: 200,
    body: { versions: [{ id: 'v2.0', status: 'CURRENT', links: [{ href: 'http://localhost:9696/v2.0', rel: 'self' }] }] },
  }),
  listExtensions: (s) => ({ status: 200, body: { extensions: extensions(s) } }),
  showExtension: (s, r) => {
    if (!extensions(s).some((x) => x.alias === r.params.alias)) throw new HttpError(404, `Extension ${r.params.alias} is not supported`);
    return { status: 200 };
  },
  getTechDump: (s) => ({
    status: 200,
    body: {
      networks: [...s.networks.values()],
      ports: [...s.ports.values()].map((p) => portView(p, s)),
      subnets: [...s.subnets.values()],
      routers: [...s.routers.values()],
    },
  }),

  listNetworks: (s, r) => ({ status: 200, body: { networks: filterItems([...s.networks.values()], r.query) } }),
  showNetwork: (s, r) => ({ status: 200, body: { network: get(s.networks, r.params.network_id, 'Network') } }),
  createNetwork: (s, r) => {
    const b = r.body.network ?? {};
    if (!b.name) throw new HttpError(400, 'Network name is a required parameter');
    validateProvider(b);
    const domain = validDnsDomain(s, b);
    const net: Network = {
      id: s.uuid(),
      name: b.name,
      description: '',
      tenant_id: TENANT_ID,
      status: 'ACTIVE',
      admin_state_up: true,
      'router:external': false,
      port_security_enabled: false,
      ovn_metadata_enabled: false,
      ovn_service_proxy_enabled: false,
      ovn_service_proxy_ip: null,
      ovn_service_proxy_port: null,
      mtu: DHCP_MTU,
      ...(s.dnsEnabled ? { dns_domain: domain ?? '' } : {}),
    };
    applyNetwork(net, b, b.name);
    s.networks.set(net.id, net);
    syncLocalnet(s, net);
    return { status: 201, body: { network: net } };
  },
  updateNetwork: (s, r) => {
    const net = get(s.networks, r.params.network_id, 'Network');
    const b = r.body.network ?? {};
    validateProvider(b);
    const domain = validDnsDomain(s, b);
    applyNetwork(net, b);
    if (domain !== undefined) net.dns_domain = domain;
    syncLocalnet(s, net);
    syncMetadata(s, net.id);
    return { status: 200, body: { network: net } };
  },
  deleteNetwork: (s, r) => {
    const net = get(s.networks, r.params.network_id, 'Network');
    const ports = [...s.ports.values()].filter((p) => p.network_id === net.id && p.name !== 'localnet_port');
    if (ports.length) throw new HttpError(409, `Unable to delete network ${net.id}: it has ${ports.length} port(s)`);
    const lb = [...s.loadbalancers.values()].find((l) => l.vip_network_id === net.id);
    if (lb) throw new HttpError(409, `Network ${net.id} is used by load balancer ${lb.id}`);
    for (const sub of [...s.subnets.values()]) if (sub.network_id === net.id) s.subnets.delete(sub.id);
    for (const p of [...s.ports.values()]) if (p.network_id === net.id) s.ports.delete(p.id);
    s.metadataIps.delete(net.id);
    s.networks.delete(net.id);
    return { status: 204 };
  },

  listSubnets: (s, r) => ({ status: 200, body: { subnets: filterItems([...s.subnets.values()], r.query) } }),
  showSubnet: (s, r) => ({ status: 200, body: { subnet: get(s.subnets, r.params.subnet_id, 'Subnet') } }),
  createSubnet: (s, r) => {
    const b = r.body.subnet ?? {};
    const net = s.networks.get(b.network_id);
    if (!net) throw new HttpError(400, `Network ${b.network_id} does not exist`);
    if (subnetOfNetwork(s, net.id)) throw new HttpError(400, `Unable to create more than one subnet for network ${net.id}`);
    const cidr = parseCidr(b.cidr);
    if (!cidr) throw new HttpError(400, `Invalid CIDR ${b.cidr}`);
    if (cidr.version !== b.ip_version) throw new HttpError(400, `The ip_version ${b.ip_version} does not match the CIDR ${b.cidr}`);
    if (b.gateway_ip) {
      const gw = parseIp(b.gateway_ip);
      if (!gw || gw.version !== cidr.version) throw new HttpError(400, `The gateway ${b.gateway_ip} does not match the ip_version ${b.ip_version}`);
      if (!cidrContains(cidr, gw)) throw new HttpError(400, `The gateway ${b.gateway_ip} is not in the CIDR ${b.cidr}`);
    }
    let mode: string | undefined;
    if (b.ipv6_address_mode !== undefined) {
      if (b.ip_version !== 6) throw new HttpError(400, 'ipv6_address_mode is only allowed for ip_version 6');
      mode = String(b.ipv6_address_mode).replace('_', '-');
      if (mode === 'dhcpv6-stateless' && cidr.prefix !== 64) throw new HttpError(400, 'A dhcpv6-stateless subnet must be a /64');
    } else if (b.ip_version === 6) {
      mode = 'dhcpv6-stateful';
    }
    const pool = allocationPool(cidr);
    const sub: Subnet = {
      id: s.uuid(),
      cidr: b.cidr,
      network_id: net.id,
      description: b.description ?? '',
      ip_version: b.ip_version,
      tenant_id: TENANT_ID,
      enable_dhcp: true,
      allocation_pools: pool ? [pool] : [],
      dns_nameservers: b.dns_nameservers ?? [],
      tags: [],
      service_types: [],
      host_routes: [],
    };
    if (b.name !== undefined) sub.name = b.name;
    if (b.gateway_ip) sub.gateway_ip = b.gateway_ip;
    if (mode) sub.ipv6_address_mode = mode as Subnet['ipv6_address_mode'];
    s.subnets.set(sub.id, sub);
    syncMetadata(s, net.id);
    for (const p of s.ports.values()) {
      if (p.network_id !== net.id || p.internal || p.fixed_ips.length) continue;
      const alloc = allocateIp(s, net.id);
      if (alloc) p.fixed_ips = [{ ip_address: alloc.ip, subnet_id: sub.id }];
    }
    return { status: 201, body: { subnet: sub } };
  },
  updateSubnet: (s, r) => {
    const sub = get(s.subnets, r.params.subnet_id, 'Subnet');
    const b = r.body.subnet ?? {};
    if (b.gateway_ip !== undefined) {
      if (!cidrContains(parseCidr(sub.cidr)!, b.gateway_ip)) throw new HttpError(400, `The gateway ${b.gateway_ip} is not in the CIDR ${sub.cidr}`);
      if (routerOfSubnet(s, sub.id)) throw new HttpError(400, `The gateway of subnet ${sub.id} cannot change while it is connected to a router`);
      sub.gateway_ip = b.gateway_ip;
    }
    if (b.name !== undefined) sub.name = b.name;
    if (b.description !== undefined) sub.description = b.description;
    if (b.dns_nameservers !== undefined) sub.dns_nameservers = b.dns_nameservers;
    syncMetadata(s, sub.network_id);
    return { status: 200, body: { subnet: sub } };
  },
  deleteSubnet: (s, r) => {
    const sub = get(s.subnets, r.params.subnet_id, 'Subnet');
    const router = routerOfSubnet(s, sub.id);
    if (router) throw new HttpError(400, `Unable to delete subnet ${sub.id}: it is connected to router ${router.id}`);
    const lb = [...s.loadbalancers.values()].find(
      (l) => l.vip_subnet_id === sub.id || [...l.pools.values()].some((p) => [...p.members.values()].some((m) => m.subnet_id === sub.id)),
    );
    if (lb) throw new HttpError(409, `Subnet ${sub.id} is used by load balancer ${lb.id}`);
    s.subnets.delete(sub.id);
    syncMetadata(s, sub.network_id);
    for (const p of s.ports.values()) p.fixed_ips = p.fixed_ips.filter((f) => f.subnet_id !== sub.id);
    return { status: 204 };
  },

  listPorts: (s, r) => ({
    status: 200,
    body: { ports: filterItems([...s.ports.values()], r.query).map((p) => portView(p, s)) },
  }),
  showPort: (s, r) => {
    const p = get(s.ports, r.params.port_id, 'Port');
    return { status: 200, body: { port: portView(p, s) } };
  },
  createPort: (s, r) => {
    const b = r.body.port ?? {};
    const net = s.networks.get(b.network_id);
    if (!net) throw new HttpError(400, `Network ${b.network_id} does not exist`);
    if (b.mac_address !== undefined && !isValidMac(b.mac_address)) throw new HttpError(400, `Invalid MAC address ${b.mac_address}`);
    const fixedIps = portAddresses(s, net.id, b.fixed_ips ?? []);
    const portSec = b.port_security_enabled ?? net.port_security_enabled;
    let sgs: string[] = b.security_groups ?? [];
    if (portSec && !b.security_groups) sgs = [ensureDefaultSg(s).id];
    for (const g of sgs) if (!s.securityGroups.has(g)) throw new HttpError(404, `Security group ${g} does not exist`);
    const dnsName = validDnsName(s, b, net.id);
    const p = newPort(s, {
      network_id: net.id,
      name: b.name ?? '',
      description: b.description ?? '',
      admin_state_up: b.admin_state_up ?? true,
      port_security_enabled: portSec,
      security_groups: sgs,
      fixed_ips: fixedIps,
      ...(b.mac_address ? { mac_address: b.mac_address } : {}),
      ...(b.device_id !== undefined ? { device_id: b.device_id } : {}),
      ...(b.device_owner !== undefined ? { device_owner: b.device_owner } : {}),
      ...(b['binding:host_id'] !== undefined ? { 'binding:host_id': b['binding:host_id'] } : {}),
      ...(dnsName ? { dns_name: dnsName } : {}),
    });
    return { status: 201, body: { port: portView(p, s) } };
  },
  updatePort: (s, r) => {
    const p = get(s.ports, r.params.port_id, 'Port');
    const b = r.body.port ?? {};
    if (b.network_id !== undefined && b.network_id !== p.network_id) throw new HttpError(500, 'Changing the network of a port is not supported');
    const dnsName = validDnsName(s, b, p.network_id);
    const lbPort = p.device_owner === 'Octavia' || p.device_owner?.startsWith('ovn-lb-hm');
    if (lbPort && (b.fixed_ips !== undefined || (b.mac_address !== undefined && b.mac_address !== p.mac_address))) {
      throw new HttpError(409, `The addresses of port ${p.id} are used by a load balancer and can not be changed`);
    }
    if (b.mac_address !== undefined) {
      if (!isValidMac(b.mac_address)) throw new HttpError(400, `Invalid MAC address ${b.mac_address}`);
      p.mac_address = b.mac_address;
    }
    if (b.fixed_ips !== undefined) {
      const entries: FixedIpEntry[] = b.fixed_ips;
      if (entries.length > 1 && p.device_owner === 'network:router_interface') throw new HttpError(400, `Router port ${p.id} can have only one fixed IP`);
      const kept = new Set(entries.filter((e) => e.ip_address).map((e) => ipKey(e.ip_address!)));
      for (const f of s.floatingips.values()) {
        if (f.port_id === p.id && f.fixed_ip_address && !kept.has(ipKey(f.fixed_ip_address))) {
          throw new HttpError(400, `Cannot update the fixed_ips of the port ${p.id}, because its original fixed_ip has been associated to a floating ip`);
        }
      }
      const old = p.fixed_ips;
      p.fixed_ips = [];
      try {
        p.fixed_ips = portAddresses(s, p.network_id, entries);
      } catch (e) {
        p.fixed_ips = old;
        throw e;
      }
    }
    for (const k of ['name', 'description', 'admin_state_up', 'device_id', 'device_owner', 'binding:host_id', 'port_security_enabled'] as const) {
      if (b[k] !== undefined) (p as unknown as Record<string, unknown>)[k] = b[k];
    }
    if (b.security_groups !== undefined) {
      for (const g of b.security_groups) if (!s.securityGroups.has(g)) throw new HttpError(404, `Security group ${g} does not exist`);
      p.security_groups = b.security_groups;
    }
    if (dnsName !== undefined) {
      if (dnsName) p.dns_name = dnsName;
      else delete p.dns_name;
    }
    return { status: 200, body: { port: portView(p, s) } };
  },
  deletePort: (s, r) => {
    const p = get(s.ports, r.params.port_id, 'Port');
    if (p.device_owner === 'network:router_interface' || p.device_owner === 'network:router_gateway') {
      throw new HttpError(409, `Port ${p.id} is a router port, remove it from the router instead`);
    }
    if (p.device_owner === 'network:floatingip') throw new HttpError(409, `Port ${p.id} holds a floating IP`);
    if (p.device_owner === 'Octavia' || p.device_owner?.startsWith('ovn-lb-hm')) throw new HttpError(409, `Port ${p.id} is used by a load balancer`);
    for (const f of s.floatingips.values()) {
      if (f.port_id === p.id) Object.assign(f, { port_id: null, fixed_ip_address: null, subnet_id: null, router_id: null, status: 'DOWN', updated_at: s.now() });
    }
    s.ports.delete(p.id);
    return { status: 204 };
  },

  listRouters: (s, r) => ({ status: 200, body: { routers: filterItems([...s.routers.values()], r.query) } }),
  showRouter: (s, r) => ({ status: 200, body: { router: get(s.routers, r.params.router_id, 'Router') } }),
  createRouter: (s, r) => {
    const b = r.body.router ?? {};
    const router: Router = {
      id: s.uuid(),
      name: b.name ?? '',
      description: b.description ?? '',
      admin_state_up: b.admin_state_up ?? true,
      status: 'ACTIVE',
      tenant_id: TENANT_ID,
      external_gateway_info: null,
      routes: [],
    };
    router.routes = validateRoutes(b.routes ?? [], !!b.external_gateway_info);
    router.status = router.admin_state_up ? 'ACTIVE' : 'INACTIVE';
    s.routers.set(router.id, router);
    try {
      if (b.external_gateway_info) setGateway(s, router, b.external_gateway_info);
    } catch (e) {
      s.routers.delete(router.id);
      throw e;
    }
    return { status: 201, body: { router } };
  },
  updateRouter: (s, r) => {
    const router = get(s.routers, r.params.router_id, 'Router');
    const b = r.body.router ?? {};
    if (b.name !== undefined) router.name = b.name;
    if (b.description !== undefined) router.description = b.description;
    router.admin_state_up = b.admin_state_up ?? true;
    router.status = router.admin_state_up ? 'ACTIVE' : 'INACTIVE';
    const gwInfo = b.external_gateway_info && Object.keys(b.external_gateway_info).length ? b.external_gateway_info : null;
    const clearGw = 'external_gateway_info' in b && !gwInfo;
    if (b.routes !== undefined) router.routes = validateRoutes(b.routes, !!gwInfo || (!clearGw && !!router.external_gateway_info));
    if (gwInfo) setGateway(s, router, gwInfo);
    if (clearGw) clearGateway(s, router);
    return { status: 200, body: { router } };
  },
  addExtraRoutes: (s, r) => {
    if (!s.atomicRoutes) throw new HttpError(404, `Incorrect path: /routers/${r.params.router_id}/add_extraroutes`);
    const router = get(s.routers, r.params.router_id, 'Router');
    router.routes = mergeRoutes(router.routes, validateRoutes(r.body.router.routes, !!router.external_gateway_info));
    return { status: 200, body: { router } };
  },
  removeExtraRoutes: (s, r) => {
    if (!s.atomicRoutes) throw new HttpError(404, `Incorrect path: /routers/${r.params.router_id}/remove_extraroutes`);
    const router = get(s.routers, r.params.router_id, 'Router');
    router.routes = withoutRoutes(router.routes, validateRoutes(r.body.router.routes, false));
    return { status: 200, body: { router } };
  },
  deleteRouter: (s, r) => {
    const router = get(s.routers, r.params.router_id, 'Router');
    if (routerPorts(s, router.id).length) throw new HttpError(409, `Router ${router.id} still has ports`);
    if (fipsOfRouter(s, router.id).length) throw new HttpError(409, `Router ${router.id} is used by floating IPs`);
    const gw = gatewayPort(s, router.id);
    if (gw) s.ports.delete(gw.id);
    s.routers.delete(router.id);
    return { status: 204 };
  },
  addRouterInterface: (s, r) => {
    const router = get(s.routers, r.params.router_id, 'Router');
    const b = r.body ?? {};
    if (!!b.subnet_id === !!b.port_id) throw new HttpError(400, 'Exactly one of subnet_id and port_id is required');
    let port: PortRec;
    let subnet: Subnet;
    if (b.subnet_id) {
      subnet = get(s.subnets, b.subnet_id, 'Subnet');
      if (!subnet.gateway_ip) throw new HttpError(400, `Subnet ${subnet.id} has no gateway, it cannot be connected to a router`);
      const other = gatewayRouterOfSubnet(s, subnet.id);
      if (other?.id === router.id) throw new HttpError(400, `Can not add subnet ${subnet.id} to router ${router.id}. Subnet is already connected to this router`);
      if (other) throw new HttpError(400, `Can not add subnet ${subnet.id} to router ${router.id}. Subnet is already connected to router ${other.id}`);
      if (routerHasPortOn(s, router.id, subnet.id)) throw new HttpError(400, `Bad router request: Router already has a port on subnet ${subnet.id}`);
      port = newPort(s, {
        network_id: subnet.network_id,
        name: 'router_port',
        device_id: router.id,
        device_owner: 'network:router_interface',
        fixed_ips: [{ ip_address: subnet.gateway_ip, subnet_id: subnet.id }],
        internal: true,
      });
    } else {
      port = get(s.ports, b.port_id, 'Port');
      if (port.device_owner === 'network:router_interface' || port.device_owner === 'network:router_gateway') {
        throw new HttpError(400, `Can not add ${port.id} to router. Port is already connected to a router`);
      }
      if (port.fixed_ips.length > 1) throw new HttpError(400, `Unable to attach port ${port.id} to router ${router.id}: a router port can have only one fixed IP`);
      const f = port.fixed_ips[0];
      if (!f?.ip_address || !f.subnet_id) throw new HttpError(400, `Port ${port.id} has no IP address`);
      subnet = get(s.subnets, f.subnet_id, 'Subnet');
      if (routerHasPortOn(s, router.id, subnet.id)) throw new HttpError(400, `Bad router request: Router already has a port on subnet ${subnet.id}`);
      port.device_id = router.id;
      port.device_owner = 'network:router_interface';
    }
    return {
      status: 200,
      body: { id: router.id, network_id: subnet.network_id, port_id: port.id, subnet_id: subnet.id, subnet_ids: [subnet.id], tenant_id: TENANT_ID },
    };
  },
  removeRouterInterface: (s, r) => {
    const router = get(s.routers, r.params.router_id, 'Router');
    const b = r.body ?? {};
    if (!b.subnet_id && !b.port_id) throw new HttpError(400, 'One of subnet_id and port_id is required');
    const gw = gatewayPort(s, router.id);
    if (b.port_id && gw && gw.id === b.port_id) {
      clearGateway(s, router);
      const subnetId = gw.fixed_ips[0]?.subnet_id ?? '';
      return { status: 200, body: { id: router.id, network_id: gw.network_id, port_id: gw.id, subnet_id: subnetId, subnet_ids: [subnetId], tenant_id: TENANT_ID } };
    }
    const port = routerPorts(s, router.id).find(
      (p) => (b.port_id ? p.id === b.port_id : true) && (b.subnet_id ? p.fixed_ips.some((f) => f.subnet_id === b.subnet_id) : true),
    );
    if (!port) throw new HttpError(404, `Router ${router.id} has no such interface`);
    const subnetId = port.fixed_ips[0]?.subnet_id ?? '';
    const usedByFip = [...s.floatingips.values()].some((f) => f.router_id === router.id && f.subnet_id === subnetId);
    if (usedByFip) throw new HttpError(409, `Interface ${port.id} of router ${router.id} is used by floating IPs`);
    for (const lb of s.loadbalancers.values()) {
      const subs = new Set([lb.vip_subnet_id, ...[...lb.pools.values()].flatMap((p) => [...p.members.values()].map((m) => m.subnet_id))]);
      if (subs.size > 1 && subs.has(subnetId)) throw new HttpError(409, `Load balancer ${lb.id} routes members through interface ${port.id}`);
    }
    s.ports.delete(port.id);
    return { status: 200, body: { id: router.id, network_id: port.network_id, port_id: port.id, subnet_id: subnetId, subnet_ids: [subnetId], tenant_id: TENANT_ID } };
  },

  listFloatingIps: (s, r) => ({
    status: 200,
    body: { floatingips: filterItems([...s.floatingips.values()].map((f) => fipView(s, f)), r.query) },
  }),
  showFloatingIp: (s, r) => ({ status: 200, body: { floatingip: fipView(s, get(s.floatingips, r.params.floatingip_id, 'Floating IP')) } }),
  createFloatingIp: (s, r) => {
    const b = r.body.floatingip ?? {};
    const net = s.networks.get(b.floating_network_id);
    if (!net) throw new HttpError(404, `Network ${b.floating_network_id} does not exist`);
    const sub = subnetOfNetwork(s, net.id);
    if (!sub || sub.ip_version !== 4) throw new HttpError(400, `Network ${net.id} has no IPv4 subnet`);
    checkFixedIpAddress(b);
    if (b.floating_ip_address) {
      const cidr = parseCidr(sub.cidr)!;
      if (!cidrContains(cidr, b.floating_ip_address)) throw new HttpError(400, `${b.floating_ip_address} is not in subnet ${sub.cidr}`);
    }
    const alloc = allocateIp(s, net.id, b.floating_ip_address);
    const ts = s.now();
    const fipId = s.uuid();
    const holder = newPort(s, {
      network_id: net.id,
      name: `fip-${fipId}`,
      device_id: fipId,
      device_owner: 'network:floatingip',
      fixed_ips: [{ ip_address: alloc!.ip, subnet_id: sub.id }],
      internal: true,
    });
    const f: FloatingIp = {
      id: fipId,
      floating_network_id: net.id,
      tenant_id: TENANT_ID,
      project_id: TENANT_ID,
      floating_ip_address: alloc!.ip,
      fixed_ip_address: null,
      subnet_id: null,
      port_id: null,
      router_id: null,
      status: 'DOWN',
      port_details: {},
      port_forwardings: [],
      description: b.description ?? '',
      created_at: ts,
      updated_at: ts,
    };
    s.floatingips.set(f.id, f);
    try {
      if (b.port_id) associate(s, f, b.port_id, b.fixed_ip_address);
    } catch (e) {
      s.floatingips.delete(f.id);
      s.ports.delete(holder.id);
      throw e;
    }
    return { status: 201, body: { floatingip: fipView(s, f) } };
  },
  updateFloatingIp: (s, r) => {
    const f = get(s.floatingips, r.params.floatingip_id, 'Floating IP');
    const b = r.body.floatingip ?? {};
    checkFixedIpAddress(b);
    if (b.description !== undefined) f.description = b.description;
    if ('port_id' in b) {
      if (b.port_id === null) Object.assign(f, { port_id: null, fixed_ip_address: null, subnet_id: null, router_id: null, status: 'DOWN' });
      else associate(s, f, b.port_id, b.fixed_ip_address);
    }
    f.updated_at = s.now();
    return { status: 200, body: { floatingip: fipView(s, f) } };
  },
  deleteFloatingIp: (s, r) => {
    const f = get(s.floatingips, r.params.floatingip_id, 'Floating IP');
    s.floatingips.delete(f.id);
    for (const p of [...s.ports.values()]) if (p.device_owner === 'network:floatingip' && p.device_id === f.id) s.ports.delete(p.id);
    return { status: 204 };
  },

  listSecurityGroups: (s, r) => {
    ensureDefaultSg(s);
    return { status: 200, body: { security_groups: filterItems([...s.securityGroups.values()].map((g) => sgWithRules(s, g)), r.query) } };
  },
  showSecurityGroup: (s, r) => ({
    status: 200,
    body: { security_group: sgWithRules(s, get(s.securityGroups, r.params.security_group_id, 'Security group')) },
  }),
  createSecurityGroup: (s, r) => {
    const b = r.body.security_group ?? {};
    reservedSgName(b.name);
    return { status: 201, body: { security_group: sgWithRules(s, createSg(s, b.name, b.description ?? '')) } };
  },
  updateSecurityGroup: (s, r) => {
    const g = get(s.securityGroups, r.params.security_group_id, 'Security group');
    const b = r.body.security_group ?? {};
    reservedSgName(b.name);
    if (b.name !== undefined) g.name = b.name;
    if (b.description !== undefined) g.description = b.description;
    g.revision_number += 1;
    g.updated_at = s.now();
    return { status: 200, body: { security_group: sgWithRules(s, g) } };
  },
  deleteSecurityGroup: (s, r) => {
    const g = get(s.securityGroups, r.params.security_group_id, 'Security group');
    if (g.name === DEFAULT_SG_NAME) throw new HttpError(400, 'The Default security group cannot be deleted');
    const used = [...s.ports.values()].filter((p) => p.security_groups.includes(g.id));
    if (used.length) throw new HttpError(400, `Security group ${g.id} is in use by ${used.length} port(s)`);
    for (const rule of [...s.sgRules.values()]) if (rule.security_group_id === g.id || rule.remote_group_id === g.id) s.sgRules.delete(rule.id);
    s.securityGroups.delete(g.id);
    return { status: 204 };
  },
  listSecurityGroupRules: (s, r) => ({ status: 200, body: { security_group_rules: filterItems([...s.sgRules.values()], r.query) } }),
  showSecurityGroupRule: (s, r) => ({
    status: 200,
    body: { security_group_rule: get(s.sgRules, r.params.security_group_rule_id, 'Security group rule') },
  }),
  createSecurityGroupRule: (s, r) => ({ status: 201, body: { security_group_rule: addRule(s, r.body.security_group_rule ?? {}) } }),
  deleteSecurityGroupRule: (s, r) => {
    const rule = get(s.sgRules, r.params.security_group_rule_id, 'Security group rule');
    s.sgRules.delete(rule.id);
    const g = rule.security_group_id ? s.securityGroups.get(rule.security_group_id) : undefined;
    if (g) {
      g.revision_number += 1;
      g.updated_at = s.now();
    }
    return { status: 204 };
  },
};

function extensions(s: Session) {
  const ext = (alias: string, name: string, description: string) => ({ alias, name, description, updated: '2013-02-01T10:00:00-00:00', links: [] });
  return [
    ext('extraroute', 'Neutron Extra Route', 'Extra routes configuration for L3 router'),
    ...(s.atomicRoutes ? [ext('extraroute-atomic', 'Atomically add/remove extra routes', 'Atomically add/remove extra routes')] : []),
    ...(s.dnsEnabled ? [ext(DNS_EXTENSION, 'DNS Integration', 'DNS Integration')] : []),
  ];
}

/** The routes normalized as the provider stores them, without duplicates; 400 for an invalid one. */
function validateRoutes(routes: { destination: string; nexthop: string }[], hasGateway: boolean) {
  const out: { destination: string; nexthop: string }[] = [];
  for (const raw of routes) {
    const rt = normalizeRoute(raw);
    const c = parseCidr(rt.destination);
    if (!c) throw new HttpError(400, `Invalid destination ${raw.destination}`);
    const hop = parseIp(rt.nexthop);
    if (!hop) throw new HttpError(400, `Invalid nexthop ${raw.nexthop}`);
    if (hop.version !== c.version) throw new HttpError(400, `Destination ${raw.destination} and nexthop ${raw.nexthop} are of different IP versions`);
    if (hasGateway && c.prefix === 0) throw new HttpError(400, 'A default route cannot be combined with an external gateway');
    if (!out.some((x) => sameRoute(x, rt))) out.push(rt);
  }
  return out;
}

 
/** Removes the external gateway and releases its address (PUT with {} or null, or remove_router_interface of the gateway port). */
function clearGateway(s: Session, router: Router) {
  const gw = gatewayPort(s, router.id);
  if (!gw) return;
  if (fipsOfRouter(s, router.id).length) throw new HttpError(409, `The gateway of router ${router.id} is used by floating IPs`);
  s.ports.delete(gw.id);
  router.external_gateway_info = null;
}

function setGateway(s: Session, router: Router, info: any) {
  const net = s.networks.get(info.network_id);
  if (!net) throw new HttpError(404, `Network ${info.network_id} does not exist`);
  const fixed = info.external_fixed_ips?.[0] ?? {};
  const sub = fixed.subnet_id ? s.subnets.get(fixed.subnet_id) : subnetOfNetwork(s, net.id);
  if (!sub || sub.network_id !== net.id) throw new HttpError(400, `Subnet ${fixed.subnet_id} is not a subnet of network ${net.id}`);
  if (!sub.gateway_ip) throw new HttpError(400, `Subnet ${sub.id} has no gateway`);
  const existing = gatewayPort(s, router.id);
  const cur = router.external_gateway_info;
  if (existing && cur) {
    if (cur.network_id !== net.id && fipsOfRouter(s, router.id).length) {
      throw new HttpError(409, `The gateway of router ${router.id} is used by floating IPs`);
    }
    const sameIp = !fixed.ip_address || fixed.ip_address === existing.fixed_ips[0]?.ip_address;
    if (cur.network_id === net.id && sameIp) {
      router.external_gateway_info = { ...cur, enable_snat: info.enable_snat ?? true };
      return;
    }
    s.ports.delete(existing.id);
  }
  const alloc = allocateIp(s, net.id, fixed.ip_address ?? undefined)!;
  newPort(s, {
    network_id: net.id,
    name: 'router_port',
    device_id: router.id,
    device_owner: 'network:router_gateway',
    fixed_ips: [{ ip_address: alloc.ip, subnet_id: sub.id }],
    internal: true,
  });
  router.external_gateway_info = {
    network_id: net.id,
    enable_snat: info.enable_snat ?? true,
    external_fixed_ips: [{ subnet_id: sub.id, ip_address: alloc.ip }],
  };
}

/** fixed_ip_address of a floating IP request: an address, and only with a port_id. */
function checkFixedIpAddress(b: { fixed_ip_address?: string | null; port_id?: string | null }) {
  if (!b.fixed_ip_address) return;
  if (!parseIp(b.fixed_ip_address)) throw new HttpError(400, `Invalid IP address: ${b.fixed_ip_address}`);
  if (!b.port_id) throw new HttpError(400, 'fixed_ip_address cannot be specified without a port_id');
}

/**
 * Associates a floating IP with an IPv4 address of a port: `fixedIp`, which a
 * port with several IPv4 addresses needs (as in Neutron), else its only one.
 * Each address of a port has at most one floating IP.
 */
function associate(s: Session, f: FloatingIp, portId: string, fixedIp?: string | null) {
  const p = s.ports.get(portId);
  if (!p) throw new HttpError(404, `Port ${portId} does not exist`);
  if (p.device_owner?.startsWith('network:')) throw new HttpError(400, `Port ${portId} cannot have a floating IP`);
  const v4 = p.fixed_ips.filter((x) => parseIp(x.ip_address)?.version === 4 && x.subnet_id);
  if (!v4.length) throw new HttpError(400, `Port ${portId} has no IPv4 address`);
  let fixed = v4[0];
  if (fixedIp) {
    const match = p.fixed_ips.find((x) => x.ip_address && ipKey(x.ip_address) === ipKey(fixedIp));
    if (!match || parseIp(match.ip_address)?.version !== 4) throw new HttpError(400, `Port ${portId} does not have fixed ip ${fixedIp}`);
    fixed = match;
  } else if (v4.length > 1) {
    throw new HttpError(400, `Port ${portId} has multiple fixed IPv4 addresses. Must provide a specific IPv4 address when assigning a floating IP`);
  }
  const other = [...s.floatingips.values()].find((x) => x.port_id === portId && x.id !== f.id && x.fixed_ip_address === fixed.ip_address);
  if (other) throw new HttpError(409, `Fixed IP ${fixed.ip_address} of port ${portId} already has floating IP ${other.id}`);
  const router = routerOfSubnet(s, fixed.subnet_id ?? '');
  if (!router || router.external_gateway_info?.network_id !== f.floating_network_id) {
    throw new HttpError(400, `Subnet ${fixed.subnet_id} of port ${portId} is not connected to a router with a gateway on network ${f.floating_network_id}`);
  }
  if (!s.gatewayChassis) throw new HttpError(400, `The gateway of router ${router.id} is not bound to a gateway chassis`);
  Object.assign(f, { port_id: p.id, fixed_ip_address: fixed.ip_address, subnet_id: fixed.subnet_id, router_id: router.id, status: 'ACTIVE' });
}
