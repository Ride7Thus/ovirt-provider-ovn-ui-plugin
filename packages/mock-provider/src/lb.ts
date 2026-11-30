// Load Balancer API (Octavia v2 subset) with the semantics of the ovn
// provider of ovirt-provider-ovn (docs/specs/nlb.md of the provider):
// one model per load balancer, provisioning_status always ACTIVE,
// operating_status computed from admin states and (simulated) health checks.
import { cidrContains, nextFreeIp, parseCidr, parseIp, type Subnet } from '@ovn-ui/shared';
import { filterItems, networkHandlers, type Handler } from './network';
import { HttpError, TENANT_ID, type PortRec, type Session } from './state';

type Status = 'ONLINE' | 'OFFLINE' | 'DEGRADED' | 'ERROR' | 'NO_MONITOR';

interface Common {
  id: string;
  name: string;
  admin_state_up: boolean;
  tags: string[];
  created_at: string;
  updated_at: string;
}
export interface MemberM extends Common {
  address: string;
  protocol_port: number;
  subnet_id: string;
  weight: number;
}
export interface HmM extends Common {
  type: 'TCP' | 'UDP-CONNECT';
  delay: number;
  timeout: number;
  max_retries: number;
  max_retries_down: number;
  pool_id: string;
}
export interface PoolM extends Common {
  description: string;
  protocol: string;
  lb_algorithm: string;
  healthmonitor_id: string | null;
  members: Map<string, MemberM>;
}
export interface ListenerM extends Common {
  description: string;
  protocol: string;
  protocol_port: number;
  default_pool_id: string | null;
  timeout_client_data: number;
  timeout_member_connect: number;
  timeout_member_data: number;
  timeout_tcp_inspect: number;
}
export interface LbModel extends Common {
  description: string;
  vip_address: string;
  vip_network_id: string;
  vip_subnet_id: string;
  vip_port_id: string;
  ownPort: boolean;
  listeners: Map<string, ListenerM>;
  pools: Map<string, PoolM>;
  healthmonitors: Map<string, HmM>;
}

const PROTOCOLS = ['TCP', 'UDP', 'SCTP'];
const HM_FOR: Record<string, string> = { TCP: 'TCP', UDP: 'UDP-CONNECT' };
const ids = (xs: Iterable<string>) => [...xs].sort().map((id) => ({ id }));

function common(s: Session, b: any): Common {
  const ts = s.now();
  return { id: s.uuid(), name: b.name ?? '', admin_state_up: b.admin_state_up ?? true, tags: b.tags ?? [], created_at: ts, updated_at: ts };
}

function touch(s: Session, o: Common, b: any, fields: string[]) {
  for (const f of ['name', 'admin_state_up', 'tags', 'description', ...fields]) if (b[f] !== undefined) (o as any)[f] = b[f];
  o.updated_at = s.now();
}

// ---------------------------------------------------------------- lookups

function allLbs(s: Session): LbModel[] {
  return [...s.loadbalancers.values()] as LbModel[];
}
function lbOf(s: Session, id: string): LbModel {
  const lb = s.loadbalancers.get(id) as LbModel | undefined;
  if (!lb) throw new HttpError(404, `Load balancer ${id} not found`);
  return lb;
}
function findListener(s: Session, id: string): { lb: LbModel; l: ListenerM } {
  for (const lb of allLbs(s)) {
    const l = lb.listeners.get(id);
    if (l) return { lb, l };
  }
  throw new HttpError(404, `Listener ${id} not found`);
}
function findPool(s: Session, id: string): { lb: LbModel; p: PoolM } {
  for (const lb of allLbs(s)) {
    const p = lb.pools.get(id);
    if (p) return { lb, p };
  }
  throw new HttpError(404, `Pool ${id} not found`);
}
function findHm(s: Session, id: string): { lb: LbModel; h: HmM } {
  for (const lb of allLbs(s)) {
    const h = lb.healthmonitors.get(id);
    if (h) return { lb, h };
  }
  throw new HttpError(404, `Health monitor ${id} not found`);
}
function subnets(s: Session): Subnet[] {
  return [...s.subnets.values()];
}
function routerOfSubnet(s: Session, subnetId: string): string | undefined {
  for (const p of s.ports.values()) {
    if (p.device_owner === 'network:router_interface' && p.fixed_ips.some((f) => f.subnet_id === subnetId)) return p.device_id;
  }
  return undefined;
}

// ---------------------------------------------------------------- statuses

function portOfAddress(s: Session, address: string): PortRec | undefined {
  return [...s.ports.values()].find((p) => p.fixed_ips.some((f) => f.ip_address === address) && p.device_owner !== 'Octavia');
}

function memberStatus(s: Session, lb: LbModel, p: PoolM, m: MemberM): Status {
  if (!lb.admin_state_up || !p.admin_state_up || !m.admin_state_up) return 'OFFLINE';
  const hm = p.healthmonitor_id ? lb.healthmonitors.get(p.healthmonitor_id) : undefined;
  if (!hm || !hm.admin_state_up) return 'NO_MONITOR';
  // northd marks the monitor offline while the member port is not bound (VM down or no port)
  const port = portOfAddress(s, m.address);
  if (!port) return 'ERROR';
  const vm = port.device_id ? s.vms.get(port.device_id) : undefined;
  if (vm && vm.status !== 'up') return 'ERROR';
  return 'ONLINE';
}

export function statuses(s: Session, lb: LbModel): Map<string, Status> {
  const st = new Map<string, Status>();
  for (const p of lb.pools.values()) {
    const ms = [...p.members.values()].map((m) => {
      const v = memberStatus(s, lb, p, m);
      st.set(m.id, v);
      return v;
    });
    let ps: Status = 'ONLINE';
    if (!lb.admin_state_up || !p.admin_state_up) ps = 'OFFLINE';
    else if (ms.length && ms.every((v) => v === 'ERROR')) ps = 'ERROR';
    else if (ms.some((v) => v === 'ERROR')) ps = 'DEGRADED';
    st.set(p.id, ps);
    const hm = p.healthmonitor_id ? lb.healthmonitors.get(p.healthmonitor_id) : undefined;
    if (hm) st.set(hm.id, !lb.admin_state_up || !hm.admin_state_up ? 'OFFLINE' : 'ONLINE');
  }
  let lbs: Status = 'ONLINE';
  for (const l of lb.listeners.values()) {
    const ps = l.default_pool_id ? st.get(l.default_pool_id) : undefined;
    const ls: Status = !lb.admin_state_up || !l.admin_state_up ? 'OFFLINE' : ps === 'ERROR' || ps === 'DEGRADED' ? 'DEGRADED' : 'ONLINE';
    st.set(l.id, ls);
    if (ls === 'DEGRADED') lbs = 'DEGRADED';
  }
  for (const p of lb.pools.values()) if (st.get(p.id) === 'ERROR' || st.get(p.id) === 'DEGRADED') lbs = 'DEGRADED';
  st.set(lb.id, lb.admin_state_up ? lbs : 'OFFLINE');
  return st;
}

// ---------------------------------------------------------------- REST views

function base(o: Common, st: Map<string, Status>) {
  return {
    id: o.id,
    name: o.name,
    admin_state_up: o.admin_state_up,
    project_id: TENANT_ID,
    tenant_id: TENANT_ID,
    provisioning_status: 'ACTIVE',
    operating_status: st.get(o.id) ?? 'ONLINE',
    tags: o.tags,
    created_at: o.created_at,
    updated_at: o.updated_at,
  };
}

function lbView(s: Session, lb: LbModel) {
  const st = statuses(s, lb);
  return {
    ...base(lb, st),
    description: lb.description,
    provider: 'ovn',
    flavor_id: null,
    availability_zone: null,
    vip_address: lb.vip_address,
    vip_network_id: lb.vip_network_id,
    vip_subnet_id: lb.vip_subnet_id,
    vip_port_id: lb.vip_port_id,
    vip_qos_policy_id: null,
    vip_vnic_type: 'normal',
    vip_sg_ids: [],
    additional_vips: [],
    listeners: ids(lb.listeners.keys()),
    pools: ids(lb.pools.keys()),
  };
}

function listenerView(s: Session, lb: LbModel, l: ListenerM) {
  return {
    ...base(l, statuses(s, lb)),
    description: l.description,
    protocol: l.protocol,
    protocol_port: l.protocol_port,
    default_pool_id: l.default_pool_id,
    loadbalancers: [{ id: lb.id }],
    connection_limit: -1,
    timeout_client_data: l.timeout_client_data,
    timeout_member_connect: l.timeout_member_connect,
    timeout_member_data: l.timeout_member_data,
    timeout_tcp_inspect: l.timeout_tcp_inspect,
    l7policies: [],
    insert_headers: {},
    allowed_cidrs: null,
    default_tls_container_ref: null,
    sni_container_refs: [],
    client_ca_tls_container_ref: null,
    client_authentication: 'NONE',
    client_crl_container_ref: null,
    tls_ciphers: null,
    tls_versions: null,
    alpn_protocols: null,
    hsts_max_age: null,
    hsts_include_subdomains: false,
    hsts_preload: false,
  };
}

function poolView(s: Session, lb: LbModel, p: PoolM) {
  return {
    ...base(p, statuses(s, lb)),
    description: p.description,
    protocol: p.protocol,
    lb_algorithm: p.lb_algorithm,
    session_persistence: null,
    healthmonitor_id: p.healthmonitor_id,
    listeners: ids([...lb.listeners.values()].filter((l) => l.default_pool_id === p.id).map((l) => l.id)),
    loadbalancers: [{ id: lb.id }],
    members: ids(p.members.keys()),
    tls_enabled: false,
    tls_container_ref: null,
    ca_tls_container_ref: null,
    crl_container_ref: null,
    tls_ciphers: null,
    tls_versions: null,
    alpn_protocols: null,
  };
}

function memberView(s: Session, lb: LbModel, m: MemberM) {
  return {
    ...base(m, statuses(s, lb)),
    address: m.address,
    protocol_port: m.protocol_port,
    subnet_id: m.subnet_id,
    weight: m.weight,
    backup: false,
    monitor_address: null,
    monitor_port: null,
    vnic_type: 'normal',
  };
}

function hmView(s: Session, lb: LbModel, h: HmM) {
  return {
    ...base(h, statuses(s, lb)),
    type: h.type,
    delay: h.delay,
    timeout: h.timeout,
    max_retries: h.max_retries,
    max_retries_down: h.max_retries_down,
    http_method: null,
    http_version: null,
    url_path: null,
    expected_codes: null,
    domain_name: null,
    pools: [{ id: h.pool_id }],
  };
}

function statusTree(s: Session, lb: LbModel) {
  const st = statuses(s, lb);
  const entry = (o: Common, extra: object = {}) => ({ id: o.id, name: o.name, provisioning_status: 'ACTIVE', operating_status: st.get(o.id), ...extra });
  const poolEntry = (p: PoolM) => {
    const hm = p.healthmonitor_id ? lb.healthmonitors.get(p.healthmonitor_id) : undefined;
    return entry(p, {
      members: [...p.members.values()].sort((a, b) => a.id.localeCompare(b.id)).map((m) => entry(m, { address: m.address, protocol_port: m.protocol_port })),
      ...(hm ? { health_monitor: entry(hm, { type: hm.type }) } : {}),
    });
  };
  const listeners = [...lb.listeners.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((l) => {
      const p = l.default_pool_id ? lb.pools.get(l.default_pool_id) : undefined;
      return entry(l, { pools: p ? [poolEntry(p)] : [] });
    });
  return { statuses: { loadbalancer: entry(lb, { listeners, pools: [...lb.pools.values()].sort((a, b) => a.id.localeCompare(b.id)).map(poolEntry) }) } };
}

// ---------------------------------------------------------------- validation + building

const vipSubnet = (s: Session, lb: LbModel) => s.subnets.get(lb.vip_subnet_id)!;

function memberSubnet(s: Session, lb: LbModel, address: string, subnetId?: string): string {
  const ip = parseIp(address);
  if (!ip) throw new HttpError(400, `Invalid member address ${address}`);
  const vip = vipSubnet(s, lb);
  if (ip.version !== vip.ip_version) throw new HttpError(400, `Member ${address} must use the IP version of the VIP (IPv${vip.ip_version})`);
  let sub: Subnet | undefined;
  if (subnetId) {
    sub = s.subnets.get(subnetId);
    if (!sub) throw new HttpError(404, `Subnet ${subnetId} not found`);
    if (!cidrContains(parseCidr(sub.cidr)!, ip)) throw new HttpError(400, `Member ${address} is not in subnet ${sub.cidr}`);
  } else {
    sub = cidrContains(parseCidr(vip.cidr)!, ip) ? vip : subnets(s).find((x) => cidrContains(parseCidr(x.cidr)!, ip));
    if (!sub) throw new HttpError(400, `No subnet of the provider contains member address ${address}`);
  }
  if (sub.id !== vip.id) {
    const r1 = routerOfSubnet(s, vip.id);
    if (!r1 || routerOfSubnet(s, sub.id) !== r1) {
      throw new HttpError(400, `Member subnet ${sub.cidr} is neither the VIP subnet nor routed to it by the same router`);
    }
  }
  return sub.id;
}

function makeMember(s: Session, lb: LbModel, p: PoolM, b: any): MemberM {
  if (b.weight !== undefined && b.weight !== 0 && b.weight !== 1) throw new HttpError(400, 'weight must be 0 or 1: OVN has no weighted backends');
  for (const m of p.members.values()) {
    if (m.address === b.address && m.protocol_port === b.protocol_port) throw new HttpError(409, `Member ${b.address}:${b.protocol_port} already exists in pool ${p.id}`);
  }
  return { ...common(s, b), address: b.address, protocol_port: b.protocol_port, subnet_id: memberSubnet(s, lb, b.address, b.subnet_id), weight: b.weight ?? 1 };
}

function makeHm(s: Session, lb: LbModel, p: PoolM, b: any): HmM {
  if (p.healthmonitor_id) throw new HttpError(409, `Pool ${p.id} already has a health monitor`);
  if (p.protocol === 'SCTP') throw new HttpError(400, 'Health monitors are not supported on SCTP pools');
  if (vipSubnet(s, lb).ip_version === 6) throw new HttpError(400, 'Health monitors are not supported on IPv6 load balancers');
  if (HM_FOR[p.protocol] !== b.type) throw new HttpError(400, `Health monitor type ${b.type} does not fit a ${p.protocol} pool (use ${HM_FOR[p.protocol]})`);
  if (b.timeout > b.delay) throw new HttpError(400, 'timeout must not be greater than delay');
  const h: HmM = {
    ...common(s, b),
    type: b.type,
    delay: b.delay,
    timeout: b.timeout,
    max_retries: b.max_retries,
    max_retries_down: b.max_retries_down ?? 3,
    pool_id: p.id,
  };
  p.healthmonitor_id = h.id;
  lb.healthmonitors.set(h.id, h);
  return h;
}

function makePool(s: Session, lb: LbModel, b: any, listener?: ListenerM): PoolM {
  if (!PROTOCOLS.includes(b.protocol)) throw new HttpError(400, `Pool protocol ${b.protocol} is not supported by the ovn provider`);
  if (b.lb_algorithm !== 'SOURCE_IP_PORT') throw new HttpError(400, `lb_algorithm ${b.lb_algorithm} is not supported by the ovn provider`);
  if (listener && listener.protocol !== b.protocol) throw new HttpError(400, `Pool protocol ${b.protocol} must match listener protocol ${listener.protocol}`);
  const p: PoolM = { ...common(s, b), description: b.description ?? '', protocol: b.protocol, lb_algorithm: b.lb_algorithm, healthmonitor_id: null, members: new Map() };
  lb.pools.set(p.id, p);
  for (const mb of b.members ?? []) {
    const m = makeMember(s, lb, p, mb);
    p.members.set(m.id, m);
  }
  if (b.healthmonitor) makeHm(s, lb, p, b.healthmonitor);
  if (listener) {
    if (listener.default_pool_id) throw new HttpError(409, `Listener ${listener.id} already has a default pool`);
    listener.default_pool_id = p.id;
  }
  return p;
}

function makeListener(s: Session, lb: LbModel, b: any): ListenerM {
  if (!PROTOCOLS.includes(b.protocol)) throw new HttpError(400, `Listener protocol ${b.protocol} is not supported by the ovn provider`);
  for (const l of lb.listeners.values()) {
    if (l.protocol === b.protocol && l.protocol_port === b.protocol_port) throw new HttpError(409, `Load balancer ${lb.id} already has a ${b.protocol} listener on port ${b.protocol_port}`);
  }
  if (b.default_pool_id && !lb.pools.has(b.default_pool_id)) throw new HttpError(404, `Pool ${b.default_pool_id} not found`);
  const l: ListenerM = {
    ...common(s, b),
    description: b.description ?? '',
    protocol: b.protocol,
    protocol_port: b.protocol_port,
    default_pool_id: b.default_pool_id ?? null,
    timeout_client_data: b.timeout_client_data ?? 50000,
    timeout_member_connect: b.timeout_member_connect ?? 5000,
    timeout_member_data: b.timeout_member_data ?? 50000,
    timeout_tcp_inspect: b.timeout_tcp_inspect ?? 0,
  };
  lb.listeners.set(l.id, l);
  if (b.default_pool) makePool(s, lb, b.default_pool, l);
  return l;
}

/** Health check ports: one per subnet with monitored members (ovn-lb-hm-<subnet id>). */
function syncHmPorts(s: Session) {
  const want = new Set<string>();
  for (const lb of allLbs(s)) {
    for (const p of lb.pools.values()) {
      if (!p.healthmonitor_id) continue;
      for (const m of p.members.values()) want.add(m.subnet_id);
    }
  }
  for (const p of [...s.ports.values()]) {
    if (p.device_owner === 'ovn-lb-hm:distributed' && !want.has(p.name.replace('ovn-lb-hm-', ''))) s.ports.delete(p.id);
  }
  for (const subnetId of want) {
    const name = `ovn-lb-hm-${subnetId}`;
    if ([...s.ports.values()].some((p) => p.name === name)) continue;
    const sub = s.subnets.get(subnetId);
    if (!sub) continue;
    const used = [...s.ports.values()].flatMap((p) => p.fixed_ips.map((f) => f.ip_address ?? '')).concat(sub.gateway_ip ? [sub.gateway_ip] : []);
    const ip = nextFreeIp(parseCidr(sub.cidr)!, used);
    const id = s.uuid();
    s.ports.set(id, {
      id,
      name,
      network_id: sub.network_id,
      tenant_id: TENANT_ID,
      mac_address: s.mac(),
      admin_state_up: true,
      fixed_ips: ip ? [{ ip_address: ip, subnet_id: sub.id }] : [],
      port_security_enabled: false,
      security_groups: [],
      device_id: subnetId,
      device_owner: 'ovn-lb-hm:distributed',
      internal: true,
    });
  }
}

/** Runs `fn` on a copy of the model so a failed request changes nothing (one transaction). */
function transact<T>(s: Session, fn: () => T): T {
  const snapshot = new Map(
    allLbs(s).map((lb) => [
      lb.id,
      {
        ...lb,
        listeners: new Map([...lb.listeners].map(([k, v]) => [k, { ...v }])),
        pools: new Map([...lb.pools].map(([k, v]) => [k, { ...v, members: new Map([...v.members].map(([mk, mv]) => [mk, { ...mv }])) }])),
        healthmonitors: new Map([...lb.healthmonitors].map(([k, v]) => [k, { ...v }])),
      },
    ]),
  );
  const ports = new Map([...s.ports].map(([k, v]) => [k, { ...v }]));
  try {
    const r = fn();
    syncHmPorts(s);
    return r;
  } catch (e) {
    s.loadbalancers = snapshot as unknown as Session['loadbalancers'];
    s.ports = ports;
    throw e;
  }
}

const neutral = (b: any) => {
  if (b.provider !== undefined && b.provider !== 'ovn') throw new HttpError(400, `Provider ${b.provider} is not supported, only ovn`);
};

// ---------------------------------------------------------------- handlers

function q(r: { query: Record<string, string> }, extra: string[]) {
  const query = { ...r.query };
  const special: Record<string, string> = {};
  for (const k of extra) if (k in query) {
    special[k] = query[k];
    delete query[k];
  }
  return { query, special };
}

export const lbHandlers: Record<string, Handler> = {
  listVersions: () => ({
    status: 200,
    body: { versions: [{ id: 'v2.0', status: 'CURRENT', updated: '2026-11-29T00:00:00Z', links: [{ href: 'http://localhost:9876/v2', rel: 'self' }] }] },
  }),

  // load balancers
  listLoadBalancers: (s, r) => ({ status: 200, body: { loadbalancers: filterItems(allLbs(s).map((lb) => lbView(s, lb)), r.query) } }),
  showLoadBalancer: (s, r) => ({ status: 200, body: { loadbalancer: lbView(s, lbOf(s, r.params.loadbalancer_id)) } }),
  createLoadBalancer: (s, r) => {
    const b = r.body.loadbalancer ?? {};
    neutral(b);
    let subnet: Subnet | undefined;
    let port: PortRec | undefined;
    if (b.vip_port_id) {
      port = s.ports.get(b.vip_port_id);
      if (!port) throw new HttpError(404, `Port ${b.vip_port_id} not found`);
      subnet = s.subnets.get(port.fixed_ips[0]?.subnet_id ?? '');
      if (!subnet) throw new HttpError(400, `Port ${b.vip_port_id} has no address`);
    } else if (b.vip_subnet_id) {
      subnet = s.subnets.get(b.vip_subnet_id);
      if (!subnet) throw new HttpError(404, `Subnet ${b.vip_subnet_id} not found`);
    } else if (b.vip_network_id) {
      subnet = subnets(s).find((x) => x.network_id === b.vip_network_id);
      if (!subnet) throw new HttpError(400, `Network ${b.vip_network_id} has no subnet`);
    } else {
      throw new HttpError(400, 'One of vip_subnet_id, vip_network_id and vip_port_id is required');
    }
    return transact(s, () => {
      const id = s.uuid();
      if (!port) {
        const used = [...s.ports.values()].flatMap((p) => p.fixed_ips.map((f) => f.ip_address ?? '')).concat(subnet!.gateway_ip ? [subnet!.gateway_ip] : []);
        let ip = b.vip_address as string | undefined;
        if (ip) {
          if (!cidrContains(parseCidr(subnet!.cidr)!, ip)) throw new HttpError(400, `VIP address ${ip} is not in subnet ${subnet!.cidr}`);
          if (used.includes(ip)) throw new HttpError(409, `VIP address ${ip} is already in use`);
        } else {
          ip = nextFreeIp(parseCidr(subnet!.cidr)!, used) ?? undefined;
          if (!ip) throw new HttpError(409, `No free address in subnet ${subnet!.cidr}`);
        }
        const pid = s.uuid();
        port = {
          id: pid,
          name: `octavia-lb-${id}`,
          network_id: subnet!.network_id,
          tenant_id: TENANT_ID,
          mac_address: s.mac(),
          admin_state_up: true,
          fixed_ips: [{ ip_address: ip, subnet_id: subnet!.id }],
          port_security_enabled: false,
          security_groups: [],
          device_id: `lb-${id}`,
          device_owner: 'Octavia',
          internal: true,
        };
        s.ports.set(pid, port);
      }
      const lb: LbModel = {
        ...common(s, b),
        id,
        description: b.description ?? '',
        vip_address: port.fixed_ips[0].ip_address!,
        vip_network_id: subnet!.network_id,
        vip_subnet_id: subnet!.id,
        vip_port_id: port.id,
        ownPort: !b.vip_port_id,
        listeners: new Map(),
        pools: new Map(),
        healthmonitors: new Map(),
      };
      s.loadbalancers.set(id, lb as never);
      for (const pb of b.pools ?? []) makePool(s, lb, pb);
      for (const lbody of b.listeners ?? []) makeListener(s, lb, lbody);
      return { status: 201, body: { loadbalancer: lbView(s, lb) } };
    });
  },
  updateLoadBalancer: (s, r) => {
    const lb = lbOf(s, r.params.loadbalancer_id);
    touch(s, lb, r.body.loadbalancer ?? {}, []);
    return { status: 200, body: { loadbalancer: lbView(s, lb) } };
  },
  deleteLoadBalancer: (s, r) => {
    const lb = lbOf(s, r.params.loadbalancer_id);
    const cascade = String(r.query.cascade).toLowerCase() === 'true';
    if (!cascade && (lb.listeners.size || lb.pools.size)) {
      throw new HttpError(400, `Load balancer ${lb.id} has listeners or pools; delete them first or use cascade=true`);
    }
    s.loadbalancers.delete(lb.id);
    if (lb.ownPort) {
      for (const f of s.floatingips.values()) {
        if (f.port_id === lb.vip_port_id) Object.assign(f, { port_id: null, fixed_ip_address: null, subnet_id: null, router_id: null, status: 'DOWN' });
      }
      s.ports.delete(lb.vip_port_id);
    }
    syncHmPorts(s);
    return { status: 204 };
  },
  showLoadBalancerStatus: (s, r) => ({ status: 200, body: statusTree(s, lbOf(s, r.params.loadbalancer_id)) }),
  showLoadBalancerStats: (s, r) => {
    lbOf(s, r.params.loadbalancer_id);
    return { status: 200, body: { stats: { bytes_in: 0, bytes_out: 0, active_connections: 0, total_connections: 0, request_errors: 0 } } };
  },
  failoverLoadBalancer: (s, r) => {
    lbOf(s, r.params.loadbalancer_id);
    return { status: 202 };
  },

  // listeners
  listListeners: (s, r) => {
    const { query, special } = q(r, ['loadbalancer_id']);
    const items = allLbs(s)
      .filter((lb) => !special.loadbalancer_id || lb.id === special.loadbalancer_id)
      .flatMap((lb) => [...lb.listeners.values()].map((l) => listenerView(s, lb, l)));
    return { status: 200, body: { listeners: filterItems(items, query) } };
  },
  showListener: (s, r) => {
    const { lb, l } = findListener(s, r.params.listener_id);
    return { status: 200, body: { listener: listenerView(s, lb, l) } };
  },
  createListener: (s, r) => {
    const b = r.body.listener ?? {};
    const lb = lbOf(s, b.loadbalancer_id);
    return transact(s, () => {
      const l = makeListener(s, lb, b);
      return { status: 201, body: { listener: listenerView(s, lb, l) } };
    });
  },
  updateListener: (s, r) => {
    const { lb, l } = findListener(s, r.params.listener_id);
    const b = r.body.listener ?? {};
    if (b.default_pool_id) {
      const p = lb.pools.get(b.default_pool_id);
      if (!p) throw new HttpError(404, `Pool ${b.default_pool_id} not found`);
      if (p.protocol !== l.protocol) throw new HttpError(400, `Pool protocol ${p.protocol} must match listener protocol ${l.protocol}`);
    }
    touch(s, l, b, ['default_pool_id', 'timeout_client_data', 'timeout_member_connect', 'timeout_member_data', 'timeout_tcp_inspect']);
    return { status: 200, body: { listener: listenerView(s, lb, l) } };
  },
  deleteListener: (s, r) => {
    const { lb, l } = findListener(s, r.params.listener_id);
    lb.listeners.delete(l.id); // its pool is kept
    return { status: 204 };
  },
  showListenerStats: (s, r) => {
    findListener(s, r.params.listener_id);
    return { status: 200, body: { stats: { bytes_in: 0, bytes_out: 0, active_connections: 0, total_connections: 0, request_errors: 0 } } };
  },

  // pools
  listPools: (s, r) => {
    const { query, special } = q(r, ['loadbalancer_id', 'listener_id']);
    const items = allLbs(s)
      .filter((lb) => !special.loadbalancer_id || lb.id === special.loadbalancer_id)
      .flatMap((lb) =>
        [...lb.pools.values()]
          .filter((p) => !special.listener_id || lb.listeners.get(special.listener_id)?.default_pool_id === p.id)
          .map((p) => poolView(s, lb, p)),
      );
    return { status: 200, body: { pools: filterItems(items, query) } };
  },
  showPool: (s, r) => {
    const { lb, p } = findPool(s, r.params.pool_id);
    return { status: 200, body: { pool: poolView(s, lb, p) } };
  },
  createPool: (s, r) => {
    const b = r.body.pool ?? {};
    let lb: LbModel;
    let listener: ListenerM | undefined;
    if (b.listener_id) ({ lb, l: listener } = findListener(s, b.listener_id));
    else if (b.loadbalancer_id) lb = lbOf(s, b.loadbalancer_id);
    else throw new HttpError(400, 'One of listener_id and loadbalancer_id is required');
    return transact(s, () => {
      const p = makePool(s, lb, b, listener);
      return { status: 201, body: { pool: poolView(s, lb, p) } };
    });
  },
  updatePool: (s, r) => {
    const { lb, p } = findPool(s, r.params.pool_id);
    touch(s, p, r.body.pool ?? {}, ['lb_algorithm']);
    return { status: 200, body: { pool: poolView(s, lb, p) } };
  },
  deletePool: (s, r) => {
    const { lb, p } = findPool(s, r.params.pool_id);
    lb.pools.delete(p.id);
    if (p.healthmonitor_id) lb.healthmonitors.delete(p.healthmonitor_id);
    for (const l of lb.listeners.values()) if (l.default_pool_id === p.id) l.default_pool_id = null;
    syncHmPorts(s);
    return { status: 204 };
  },

  // members
  listMembers: (s, r) => {
    const { lb, p } = findPool(s, r.params.pool_id);
    return { status: 200, body: { members: filterItems([...p.members.values()].map((m) => memberView(s, lb, m)), r.query) } };
  },
  showMember: (s, r) => {
    const { lb, p } = findPool(s, r.params.pool_id);
    const m = p.members.get(r.params.member_id);
    if (!m) throw new HttpError(404, `Member ${r.params.member_id} not found`);
    return { status: 200, body: { member: memberView(s, lb, m) } };
  },
  createMember: (s, r) => {
    const { lb, p } = findPool(s, r.params.pool_id);
    return transact(s, () => {
      const m = makeMember(s, lb, p, r.body.member ?? {});
      p.members.set(m.id, m);
      return { status: 201, body: { member: memberView(s, lb, m) } };
    });
  },
  replaceMembers: (s, r) => {
    const { lb, p } = findPool(s, r.params.pool_id);
    return transact(s, () => {
      const next = new Map<string, MemberM>();
      for (const b of r.body.members ?? []) {
        const old = [...p.members.values()].find((m) => m.address === b.address && m.protocol_port === b.protocol_port);
        if (old) {
          if (b.weight !== undefined && b.weight !== 0 && b.weight !== 1) throw new HttpError(400, 'weight must be 0 or 1');
          touch(s, old, b, ['weight']);
          next.set(old.id, old);
        } else {
          const tmp: PoolM = { ...p, members: next };
          const m = makeMember(s, lb, tmp, b);
          next.set(m.id, m);
        }
      }
      p.members = next;
      return { status: 202 };
    });
  },
  updateMember: (s, r) => {
    const { lb, p } = findPool(s, r.params.pool_id);
    const m = p.members.get(r.params.member_id);
    if (!m) throw new HttpError(404, `Member ${r.params.member_id} not found`);
    const b = r.body.member ?? {};
    if (b.weight !== undefined && b.weight !== 0 && b.weight !== 1) throw new HttpError(400, 'weight must be 0 or 1');
    touch(s, m, b, ['weight']);
    return { status: 200, body: { member: memberView(s, lb, m) } };
  },
  deleteMember: (s, r) => {
    const { p } = findPool(s, r.params.pool_id);
    if (!p.members.delete(r.params.member_id)) throw new HttpError(404, `Member ${r.params.member_id} not found`);
    syncHmPorts(s);
    return { status: 204 };
  },

  // health monitors
  listHealthMonitors: (s, r) => {
    const { query, special } = q(r, ['pool_id']);
    const items = allLbs(s).flatMap((lb) =>
      [...lb.healthmonitors.values()].filter((h) => !special.pool_id || h.pool_id === special.pool_id).map((h) => hmView(s, lb, h)),
    );
    return { status: 200, body: { healthmonitors: filterItems(items, query) } };
  },
  showHealthMonitor: (s, r) => {
    const { lb, h } = findHm(s, r.params.healthmonitor_id);
    return { status: 200, body: { healthmonitor: hmView(s, lb, h) } };
  },
  createHealthMonitor: (s, r) => {
    const b = r.body.healthmonitor ?? {};
    const { lb, p } = findPool(s, b.pool_id);
    return transact(s, () => {
      const h = makeHm(s, lb, p, b);
      return { status: 201, body: { healthmonitor: hmView(s, lb, h) } };
    });
  },
  updateHealthMonitor: (s, r) => {
    const { lb, h } = findHm(s, r.params.healthmonitor_id);
    const b = r.body.healthmonitor ?? {};
    const delay = b.delay ?? h.delay;
    const timeout = b.timeout ?? h.timeout;
    if (timeout > delay) throw new HttpError(400, 'timeout must not be greater than delay');
    touch(s, h, b, ['delay', 'timeout', 'max_retries', 'max_retries_down']);
    return { status: 200, body: { healthmonitor: hmView(s, lb, h) } };
  },
  deleteHealthMonitor: (s, r) => {
    const { lb, h } = findHm(s, r.params.healthmonitor_id);
    lb.healthmonitors.delete(h.id);
    const p = lb.pools.get(h.pool_id);
    if (p) p.healthmonitor_id = null;
    syncHmPorts(s);
    return { status: 204 };
  },

  // general
  listProviders: () => ({ status: 200, body: { providers: [{ name: 'ovn', description: 'OVN provider of ovirt-provider-ovn: distributed L4 load balancing' }] } }),
  listFlavorCapabilities: (_s, r) => {
    if (r.params.provider !== 'ovn') throw new HttpError(400, `Provider ${r.params.provider} is not supported`);
    return { status: 200, body: { flavor_capabilities: [] } };
  },
  listAvailabilityZoneCapabilities: (_s, r) => {
    if (r.params.provider !== 'ovn') throw new HttpError(400, `Provider ${r.params.provider} is not supported`);
    return { status: 200, body: { availability_zone_capabilities: [] } };
  },
  listFlavors: () => ({ status: 200, body: { flavors: [] } }),
  listFlavorProfiles: () => ({ status: 200, body: { flavorprofiles: [] } }),
  listAvailabilityZones: () => ({ status: 200, body: { availability_zones: [] } }),
  listAvailabilityZoneProfiles: () => ({ status: 200, body: { availability_zone_profiles: [] } }),
  listL7Policies: () => ({ status: 200, body: { l7policies: [] } }),
  createL7Policy: () => {
    throw new HttpError(400, 'L7 policies are not supported by the ovn provider');
  },
  listQuotas: () => ({ status: 200, body: { quotas: [{ ...unlimited(), project_id: TENANT_ID }] } }),
  showDefaultQuota: () => ({ status: 200, body: { quota: unlimited() } }),
  showProjectQuota: () => ({ status: 200, body: { quota: unlimited() } }),
};

function unlimited() {
  return { load_balancer: -1, loadbalancer: -1, listener: -1, pool: -1, member: -1, health_monitor: -1, healthmonitor: -1, l7policy: -1, l7rule: -1 };
}

// ---------------------------------------------------------------- seed

function create(s: Session, op: string, body: unknown, params: Record<string, string> = {}): any {
  return lbHandlers[op](s, { params, query: {}, body }).body;
}

export function seedLoadBalancers(s: Session, ctx: Record<string, any>): void {
  const vmIp = (name: string) => {
    const vm = [...s.vms.values()].find((v) => v.name === name)!;
    return [...s.ports.values()].find((p) => p.device_id === vm.id)!.fixed_ips[0].ip_address!;
  };
  // TCP 80/443 with a health monitor: all members up -> ONLINE
  create(s, 'createLoadBalancer', {
    loadbalancer: {
      name: 'web-lb',
      description: 'Public web frontend',
      vip_subnet_id: ctx.webS.id,
      listeners: [
        {
          name: 'http',
          protocol: 'TCP',
          protocol_port: 80,
          default_pool: {
            name: 'web-http',
            protocol: 'TCP',
            lb_algorithm: 'SOURCE_IP_PORT',
            members: ['web-01', 'web-02', 'web-03', 'web-04'].map((n) => ({ name: n, address: vmIp(n), protocol_port: 80 })),
            healthmonitor: { name: 'web-http-check', type: 'TCP', delay: 5, timeout: 3, max_retries: 3 },
          },
        },
        {
          name: 'https',
          protocol: 'TCP',
          protocol_port: 443,
          default_pool: {
            name: 'web-https',
            protocol: 'TCP',
            lb_algorithm: 'SOURCE_IP_PORT',
            members: ['web-01', 'web-02'].map((n) => ({ name: n, address: vmIp(n), protocol_port: 443 })),
          },
        },
      ],
    },
  });
  // UDP without monitor -> members NO_MONITOR
  create(s, 'createLoadBalancer', {
    loadbalancer: {
      name: 'dns-lb',
      description: 'Internal resolvers',
      vip_subnet_id: ctx.appS.id,
      vip_address: '10.10.2.53',
      listeners: [
        {
          name: 'dns',
          protocol: 'UDP',
          protocol_port: 53,
          default_pool: {
            name: 'resolvers',
            protocol: 'UDP',
            lb_algorithm: 'SOURCE_IP_PORT',
            members: ['app-01', 'app-02', 'app-03'].map((n) => ({ name: n, address: vmIp(n), protocol_port: 53 })),
          },
        },
      ],
    },
  });
  // monitored pool with a member that has no running port -> DEGRADED, floating IP on the VIP
  const db = create(s, 'createLoadBalancer', {
    loadbalancer: {
      name: 'db-lb',
      description: 'PostgreSQL primary/replica',
      vip_network_id: ctx.dbS.network_id,
      listeners: [
        {
          name: 'postgres',
          protocol: 'TCP',
          protocol_port: 5432,
          timeout_client_data: 300000,
          timeout_member_data: 300000,
          default_pool: {
            name: 'postgres',
            protocol: 'TCP',
            lb_algorithm: 'SOURCE_IP_PORT',
            members: [
              { name: 'db-01', address: vmIp('db-01'), protocol_port: 5432 },
              { name: 'db-02', address: vmIp('db-02'), protocol_port: 5432, weight: 0 },
              { name: 'db-legacy', address: '10.10.3.99', protocol_port: 5432 },
            ],
            healthmonitor: { name: 'postgres-check', type: 'TCP', delay: 10, timeout: 5, max_retries: 2, max_retries_down: 3 },
          },
        },
      ],
    },
  }).loadbalancer;
  if (s.gatewayChassis) {
    networkHandlers.createFloatingIp(s, {
      params: {},
      query: {},
      body: { floatingip: { floating_network_id: ctx.ext2.id, floating_ip_address: '198.51.100.50', description: 'db-lb VIP', port_id: db.vip_port_id } },
    });
  }
}
