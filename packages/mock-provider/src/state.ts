// In-memory state of one mock session (one token = one isolated provider).
import type { FloatingIp, Network, Port, Router, SecurityGroup, SecurityGroupRule, Subnet } from '@ovn-ui/shared';
import type { LbModel } from './lb';

export const TENANT_ID = '00000000000000000000000000000001';
export const TENANT_NAME = 'ovirt-provider-ovn';
export const DEFAULT_SG_NAME = 'Default';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  504: 'Gateway Timeout',
};

/**
 * Port as stored: the REST shape plus internal flags. Like the provider,
 * GET /ports lists every port it created (all have ovirt_nic_name): VM NICs,
 * router interfaces/gateways ("router_port"), floating IP holders
 * ("fip-<id>"), load balancer VIP and health check ports. Router ports have
 * the MAC "router" (their LSP addresses are "router").
 */
export interface PortRec extends Omit<Port, 'status' | 'description'> {
  description?: string;
  /** Created by the provider itself (not by the engine or a user). */
  internal?: boolean;
  /** Logical_Switch_Port.up: bound by a chassis (the port of a running VM). */
  up?: boolean;
}

/**
 * REST status (provider 1.3.1): ACTIVE when the port is enabled and up in
 * OVN, DOWN otherwise. ovn-northd sets router ports up itself.
 */
export function portStatus(p: PortRec): 'ACTIVE' | 'DOWN' {
  const router = p.device_owner === 'network:router_interface' || p.device_owner === 'network:router_gateway';
  return p.admin_state_up && (p.up || router) ? 'ACTIVE' : 'DOWN';
}

export interface EngineVmRec {
  id: string;
  name: string;
  status: 'up' | 'down' | 'paused' | 'migrating';
  cluster: string;
  host?: string;
  /** vNIC ids: the device_id of the VM's ports, as the engine sets it */
  nics: string[];
}

export interface Fault {
  /** "<api>:<operationId>", e.g. "network:createNetwork" */
  op: string;
  status: number;
  message: string;
  times: number;
}

/** Deterministic PRNG (mulberry32) so ids are stable between runs. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Session {
  readonly token: string;
  readonly scenario: string;
  networks = new Map<string, Network>();
  subnets = new Map<string, Subnet>();
  ports = new Map<string, PortRec>();
  routers = new Map<string, Router>();
  floatingips = new Map<string, FloatingIp>();
  securityGroups = new Map<string, SecurityGroup>();
  sgRules = new Map<string, SecurityGroupRule>();
  /** load balancer id -> the whole model (listeners, pools, members, monitors) */
  loadbalancers = new Map<string, LbModel>();
  vms = new Map<string, EngineVmRec>();
  /** network id -> IP of its metadata port (a localport, not listed by GET /ports) */
  metadataIps = new Map<string, string>();
  faults: Fault[] = [];
  /** Gateway chassis configured ([NETWORK] ovn-gateway-chassis); without it FIPs cannot be associated. */
  gatewayChassis = true;
  /** octavia-port != 0 */
  lbEnabled = true;
  /** extraroute-atomic (provider 1.6.0): add_extraroutes and remove_extraroutes; 1.5.0 answers them with 404 */
  atomicRoutes = true;
  /** [NETWORK] ovn-dns-enabled (provider 1.6.0): the dns-integration extension; off by default, as in the provider. */
  dnsEnabled = false;
  private rnd: () => number;
  private clock: number;

  constructor(token: string, scenario: string, seed = 20261129) {
    this.token = token;
    this.scenario = scenario;
    this.rnd = prng(seed);
    this.clock = Date.parse('2026-11-29T10:00:00Z');
  }

  uuid(): string {
    const hex = Array.from({ length: 32 }, () => Math.floor(this.rnd() * 16).toString(16));
    hex[12] = '4';
    hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
    const h = hex.join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  /** The VM of a port's device_id: a VM id or one of its vNIC ids. */
  vmOf(deviceId: string | null | undefined): EngineVmRec | undefined {
    if (!deviceId) return undefined;
    return this.vms.get(deviceId) ?? [...this.vms.values()].find((v) => v.nics.includes(deviceId));
  }

  mac(): string {
    const used = new Set([...this.ports.values()].map((p) => p.mac_address));
    for (;;) {
      const b = Array.from({ length: 3 }, () => Math.floor(this.rnd() * 256).toString(16).padStart(2, '0'));
      const m = `56:6f:${['1c', ...b].slice(0, 4).join(':')}`;
      if (!used.has(m)) return m;
    }
  }

  /** Advances the fake clock and returns an ISO timestamp with a Z suffix. */
  now(): string {
    this.clock += 60_000;
    return new Date(this.clock).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  takeFault(op: string): Fault | undefined {
    const i = this.faults.findIndex((f) => f.op === op || f.op === '*');
    if (i < 0) return undefined;
    const f = this.faults[i];
    if (--f.times <= 0) this.faults.splice(i, 1);
    return f;
  }
}

export function notFound(kind: string, id: string): HttpError {
  return new HttpError(404, `${kind} ${id} does not exist`);
}

export function get<T>(map: Map<string, T>, id: string, kind: string): T {
  const v = map.get(id);
  if (!v) throw notFound(kind, id);
  return v;
}
