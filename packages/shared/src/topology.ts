// Network topology as a graph, derived from the provider's resources only
// (pure function, unit tested; rendering is the UI's business).
//
//   external network ── router ── switch (network + subnet) ── VM / port
//          ╎                          │
//      floating IP ┄┄ VM / LB VIP     └── load balancer ┄┄ members (VMs)
//
// A network is "external" when it is physical or used as a router gateway or
// floating IP network, otherwise a switch. NICs of one VM form one node (a
// port's device_id is the VM id or, for ports of the engine, a vNIC id); ports without VM get their own. LB members are linked to the VM/port
// that has their address. A floating IP is a node between its target and its
// external network.
import { portIps } from './ip';
import type { EngineVm, FloatingIp, LoadBalancer, Network, Port, Router, Subnet } from './types';

export type NodeKind = 'external' | 'router' | 'switch' | 'vm' | 'port' | 'lb' | 'fip';
export type EdgeKind = 'gateway' | 'interface' | 'nic' | 'vip' | 'member' | 'fip-target' | 'fip-network';

export interface TopoNode {
  id: string;
  kind: NodeKind;
  label: string;
  /** second line: CIDR, VIP, address, ... */
  sub?: string;
  /** up | down | warn | unknown (drives the color, always paired with a label) */
  state: 'up' | 'down' | 'warn' | 'unknown';
  /** id of the resource behind the node, for links */
  ref: string;
  /** all IPs/names the search matches */
  search: string;
}

export interface TopoEdge {
  id: string;
  kind: EdgeKind;
  source: string;
  target: string;
  label?: string;
  state?: 'up' | 'down' | 'warn' | 'unknown';
}

export interface LbMember {
  lbId: string;
  address: string;
  protocolPort: number;
  status: string;
}

export interface TopologyInput {
  networks: Network[];
  subnets: Subnet[];
  ports: Port[];
  routers: Router[];
  floatingips: FloatingIp[];
  loadbalancers?: LoadBalancer[];
  members?: LbMember[];
  vms?: EngineVm[];
}

export interface Topology {
  nodes: TopoNode[];
  edges: TopoEdge[];
}

const SERVICE_OWNERS = new Set(['network:router_interface', 'network:router_gateway', 'network:floatingip', 'Octavia']);
/** The provider's own ports: router, gateway, floating IP, LB, and the localnet port of physical networks. */
const isService = (p: Port) =>
  SERVICE_OWNERS.has(p.device_owner ?? '') || (p.device_owner ?? '').startsWith('ovn-lb-hm') || (p.name === 'localnet_port' && !p.device_owner);

export const nodeId = {
  network: (id: string) => `net:${id}`,
  router: (id: string) => `router:${id}`,
  vm: (id: string) => `vm:${id}`,
  port: (id: string) => `port:${id}`,
  lb: (id: string) => `lb:${id}`,
  fip: (id: string) => `fip:${id}`,
};

function lbState(s: string): TopoNode['state'] {
  return s === 'ONLINE' ? 'up' : s === 'OFFLINE' ? 'down' : s === 'DEGRADED' ? 'warn' : s === 'ERROR' ? 'down' : 'unknown';
}

export function buildTopology(input: TopologyInput): Topology {
  const nodes = new Map<string, TopoNode>();
  const edges = new Map<string, TopoEdge>();
  const addEdge = (e: TopoEdge) => {
    if (nodes.has(e.source) && nodes.has(e.target)) edges.set(e.id, e);
  };
  const subnetByNet = new Map(input.subnets.map((s) => [s.network_id, s]));
  const vms = new Map((input.vms ?? []).flatMap((v) => [v.id, ...(v.nics ?? [])].map((id) => [id, v] as const)));
  const gatewayNets = new Set(input.routers.map((r) => r.external_gateway_info?.network_id).filter(Boolean) as string[]);
  const fipNets = new Set(input.floatingips.map((f) => f.floating_network_id));

  for (const n of input.networks) {
    const s = subnetByNet.get(n.id);
    const external = !!n['provider:network_type'] || gatewayNets.has(n.id) || fipNets.has(n.id);
    nodes.set(nodeId.network(n.id), {
      id: nodeId.network(n.id),
      kind: external ? 'external' : 'switch',
      label: n.name,
      sub: s ? s.cidr : undefined,
      state: s ? 'up' : 'warn',
      ref: n.id,
      search: [n.name, s?.cidr, s?.name, s?.gateway_ip].filter(Boolean).join(' '),
    });
  }

  for (const r of input.routers) {
    const gw = r.external_gateway_info;
    nodes.set(nodeId.router(r.id), {
      id: nodeId.router(r.id),
      kind: 'router',
      label: r.name || r.id.slice(0, 8),
      sub: gw ? (gw.enable_snat ? 'SNAT' : 'no SNAT') : undefined,
      state: r.admin_state_up ? 'up' : 'down',
      ref: r.id,
      search: [r.name, gw?.external_fixed_ips[0]?.ip_address].filter(Boolean).join(' '),
    });
    if (gw) {
      addEdge({
        id: `gw:${r.id}`,
        kind: 'gateway',
        source: nodeId.network(gw.network_id),
        target: nodeId.router(r.id),
        label: gw.external_fixed_ips[0]?.ip_address ?? undefined,
      });
    }
  }

  for (const p of input.ports) {
    if (p.device_owner === 'network:router_interface' && p.device_id) {
      addEdge({
        id: `if:${p.id}`,
        kind: 'interface',
        source: nodeId.router(p.device_id),
        target: nodeId.network(p.network_id),
        label: p.fixed_ips[0]?.ip_address ?? undefined,
      });
    }
  }

  const portNode = new Map<string, string>();
  for (const p of input.ports) {
    if (isService(p)) continue;
    const vm = p.device_id ? vms.get(p.device_id) : undefined;
    const ips = portIps(p);
    const ip = ips.length > 1 ? `${ips[0]} +${ips.length - 1}` : ips[0];
    const allIps = ips.join(' ');
    let id: string;
    if (p.device_id && (vm || p.device_owner === 'oVirt')) {
      const vmId = vm?.id ?? p.device_id;
      id = nodeId.vm(vmId);
      const existing = nodes.get(id);
      if (existing) existing.search += ` ${allIps} ${p.mac_address ?? ''}`;
      else {
        nodes.set(id, {
          id,
          kind: 'vm',
          label: vm?.name ?? p.device_id.slice(0, 8),
          sub: vm?.status,
          state: vm ? (vm.status === 'up' ? 'up' : vm.status === 'down' ? 'down' : 'warn') : 'unknown',
          ref: vmId,
          search: [vm?.name, p.device_id, allIps, p.mac_address].filter(Boolean).join(' '),
        });
      }
    } else {
      id = nodeId.port(p.id);
      nodes.set(id, {
        id,
        kind: 'port',
        label: p.name || p.id.slice(0, 8),
        sub: ip,
        state: p.status === 'ACTIVE' ? 'up' : 'down',
        ref: p.id,
        search: [p.name, p.id, allIps, p.mac_address].filter(Boolean).join(' '),
      });
    }
    portNode.set(p.id, id);
    addEdge({ id: `nic:${p.id}`, kind: 'nic', source: nodeId.network(p.network_id), target: id, label: ip, state: p.status === 'ACTIVE' ? 'up' : 'down' });
  }

  const addrNode = new Map<string, string>();
  for (const p of input.ports) {
    const n = portNode.get(p.id);
    if (n) for (const f of p.fixed_ips) if (f.ip_address) addrNode.set(f.ip_address, n);
  }
  for (const lb of input.loadbalancers ?? []) {
    const id = nodeId.lb(lb.id);
    nodes.set(id, {
      id,
      kind: 'lb',
      label: lb.name || lb.id.slice(0, 8),
      sub: lb.vip_address,
      state: lbState(lb.operating_status),
      ref: lb.id,
      search: [lb.name, lb.vip_address, lb.operating_status].join(' '),
    });
    portNode.set(lb.vip_port_id, id);
    addEdge({ id: `vip:${lb.id}`, kind: 'vip', source: nodeId.network(lb.vip_network_id), target: id, label: lb.vip_address });
  }
  for (const m of input.members ?? []) {
    const target = addrNode.get(m.address);
    if (!target) continue;
    const existing = edges.get(`member:${m.lbId}:${target}`);
    const state = lbState(m.status === 'NO_MONITOR' ? 'ONLINE' : m.status);
    if (existing) {
      existing.label = `${existing.label}, ${m.protocolPort}`;
      if (state === 'down') existing.state = 'down';
      continue;
    }
    addEdge({ id: `member:${m.lbId}:${target}`, kind: 'member', source: nodeId.lb(m.lbId), target, label: `:${m.protocolPort}`, state });
  }

  for (const f of input.floatingips) {
    const id = nodeId.fip(f.id);
    nodes.set(id, {
      id,
      kind: 'fip',
      label: f.floating_ip_address,
      sub: f.port_id ? undefined : 'free',
      state: f.status === 'ACTIVE' ? 'up' : 'unknown',
      ref: f.id,
      search: [f.floating_ip_address, f.fixed_ip_address, f.description].filter(Boolean).join(' '),
    });
    addEdge({ id: `fipnet:${f.id}`, kind: 'fip-network', source: nodeId.network(f.floating_network_id), target: id });
    const target = f.port_id ? portNode.get(f.port_id) : undefined;
    if (target) addEdge({ id: `fipto:${f.id}`, kind: 'fip-target', source: id, target, label: f.fixed_ip_address ?? undefined });
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** Rank of a kind from the outside in (used to highlight the path to the outside). */
export const RANK: Record<NodeKind, number> = { external: 0, fip: 1, router: 1, switch: 2, lb: 3, vm: 4, port: 4 };

/**
 * Nodes and edges on the way from `start` to the external networks (moving to
 * lower ranks), plus the direct neighbours of `start`: what a VM, LB or
 * router depends on.
 */
export function pathToOutside(t: Topology, start: string): { nodes: Set<string>; edges: Set<string> } {
  const byId = new Map(t.nodes.map((n) => [n.id, n]));
  const nodes = new Set([start]);
  const edges = new Set<string>();
  const adj = new Map<string, TopoEdge[]>();
  for (const e of t.edges) {
    for (const k of [e.source, e.target]) adj.set(k, [...(adj.get(k) ?? []), e]);
  }
  for (const e of adj.get(start) ?? []) {
    edges.add(e.id);
    nodes.add(e.source === start ? e.target : e.source);
  }
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift()!;
    const rank = RANK[byId.get(cur)!.kind];
    for (const e of adj.get(cur) ?? []) {
      const other = e.source === cur ? e.target : e.source;
      const o = byId.get(other);
      if (!o || RANK[o.kind] >= rank || e.kind === 'member') continue;
      edges.add(e.id);
      if (!nodes.has(other) || !queue.includes(other)) {
        nodes.add(other);
        queue.push(other);
      }
    }
  }
  return { nodes, edges };
}

/** The part of the graph that belongs to one router: its switches, their VMs/LBs, the router's external network and FIPs. */
export function routerSubgraph(t: Topology, routerNodeId: string): Set<string> {
  const keep = new Set([routerNodeId]);
  const switches = new Set<string>();
  for (const e of t.edges) {
    if (e.kind === 'interface' && e.source === routerNodeId) switches.add(e.target);
    if (e.kind === 'gateway' && e.target === routerNodeId) keep.add(e.source);
  }
  for (const s of switches) keep.add(s);
  for (const e of t.edges) {
    if ((e.kind === 'nic' || e.kind === 'vip') && switches.has(e.source)) keep.add(e.target);
  }
  for (const e of t.edges) {
    if (e.kind === 'fip-target' && keep.has(e.target)) keep.add(e.source);
  }
  return keep;
}

/**
 * The part of the graph around one network (switch): the switch, what is
 * attached to it (routers, VMs, ports, LB VIPs), the routers' way out
 * (gateway external networks) and the floating IPs of what is kept.
 */
export function networkSubgraph(t: Topology, switchNodeId: string): Set<string> {
  const keep = new Set([switchNodeId]);
  const routers = new Set<string>();
  for (const e of t.edges) {
    if (e.kind === 'interface' && e.target === switchNodeId) routers.add(e.source);
    if ((e.kind === 'nic' || e.kind === 'vip') && e.source === switchNodeId) keep.add(e.target);
  }
  for (const r of routers) keep.add(r);
  for (const e of t.edges) {
    if (e.kind === 'gateway' && routers.has(e.target)) keep.add(e.source);
  }
  for (const e of t.edges) {
    if (e.kind === 'fip-target' && keep.has(e.target)) keep.add(e.source);
  }
  return keep;
}
