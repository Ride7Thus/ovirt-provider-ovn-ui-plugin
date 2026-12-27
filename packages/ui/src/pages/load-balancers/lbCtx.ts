import { useMemo } from 'react';
import type { HealthMonitor, Listener, LoadBalancer, Pool, Port, Subnet } from '@ovn-ui/shared';
import { indexBy, isServicePort, keys, lbKeys, routerInterfaces, useFloatingIps, useHealthMonitors, useListeners, useLoadBalancers, useNetworks, usePools, usePorts, useRouters, useSubnets, useVms } from '../../app/data';

export const LB_INVALIDATE = [lbKeys.all, keys.ports, keys.floatingips];

export interface LbChildren {
  listeners: Listener[];
  pools: Pool[];
  hms: HealthMonitor[];
}

/** Everything the load balancer pages need, indexed. */
export function useLbCtx() {
  const lbs = useLoadBalancers();
  const listeners = useListeners();
  const pools = usePools();
  const hms = useHealthMonitors();
  const ports = usePorts();
  const subnets = useSubnets();
  const networks = useNetworks();
  const routers = useRouters();
  const fips = useFloatingIps();
  const vms = useVms();
  const [lbsD, listenersD, poolsD, hmsD, portsD, subnetsD, networksD, routersD, fipsD, vmsById] = [
    lbs.data,
    listeners.data,
    pools.data,
    hms.data,
    ports.data,
    subnets.data,
    networks.data,
    routers.data,
    fips.data,
    vms.byId,
  ];
  const derived = useMemo(() => {
    const children = new Map<string, LbChildren>();
    const get = (id: string) => {
      let c = children.get(id);
      if (!c) children.set(id, (c = { listeners: [], pools: [], hms: [] }));
      return c;
    };
    for (const lb of lbsD ?? []) get(lb.id);
    for (const l of listenersD ?? []) for (const ref of l.loadbalancers as { id: string }[]) get(ref.id).listeners.push(l);
    for (const p of poolsD ?? []) for (const ref of p.loadbalancers as { id: string }[]) get(ref.id).pools.push(p);
    const poolLb = new Map<string, string>();
    for (const [lbId, c] of children) for (const p of c.pools) poolLb.set(p.id, lbId);
    for (const h of hmsD ?? []) {
      const pid = (h.pools as { id: string }[])[0]?.id;
      const lbId = pid ? poolLb.get(pid) : undefined;
      if (lbId) get(lbId).hms.push(h);
    }
    const subnetMap = indexBy(subnetsD);
    const subnetRouter = new Map<string, string>();
    for (const i of routerInterfaces(portsD)) if (i.subnetId) subnetRouter.set(i.subnetId, i.routerId);

    /** Subnets members of a load balancer can be on: the VIP subnet, or routed to it by the same router, same IP version. */
    const memberSubnets = (lb: LoadBalancer): Subnet[] => {
      const vip = subnetMap.get(lb.vip_subnet_id);
      if (!vip) return [];
      const r = subnetRouter.get(vip.id);
      return (subnetsD ?? []).filter((s) => s.ip_version === vip.ip_version && (s.id === vip.id || (r && subnetRouter.get(s.id) === r)));
    };
    const memberCandidates = (lb: LoadBalancer): Port[] => {
      const allowed = new Set(memberSubnets(lb).map((s) => s.id));
      return (portsD ?? []).filter((p) => !isServicePort(p) && p.fixed_ips.some((f) => f.subnet_id && allowed.has(f.subnet_id) && f.ip_address));
    };
    /** Each address of the candidate ports that can be a member: a port with several fixed IPs gives several. */
    const memberTargets = (lb: LoadBalancer): { key: string; port: Port; address: string }[] => {
      const allowed = new Set(memberSubnets(lb).map((s) => s.id));
      return memberCandidates(lb).flatMap((p) =>
        p.fixed_ips.filter((f) => f.ip_address && f.subnet_id && allowed.has(f.subnet_id)).map((f) => ({ key: `${p.id} ${f.ip_address}`, port: p, address: f.ip_address! })),
      );
    };
    const portLabel = (p: Port, address = p.fixed_ips[0]?.ip_address ?? '') => {
      const vm = vmsById.get(p.device_id ?? '');
      return `${vm ? `${vm.name} / ` : ''}${p.name || p.id.slice(0, 8)} — ${address}`;
    };
    /** VM (name) behind a member address, if any. */
    const vmOfAddress = (address: string) => {
      const p = (portsD ?? []).find((x) => !isServicePort(x) && x.fixed_ips.some((f) => f.ip_address === address));
      return p?.device_id ? vmsById.get(p.device_id) : undefined;
    };
    const fipsOnVip = (lb: LoadBalancer) => (fipsD ?? []).filter((f) => f.port_id === lb.vip_port_id);
    /** Free floating IPs that can go on the VIP: on the gateway network of the router of the VIP subnet. */
    const freeFipsForVip = (lb: LoadBalancer) => {
      const r = (routersD ?? []).find((x) => x.id === subnetRouter.get(lb.vip_subnet_id));
      const net = r?.external_gateway_info?.network_id;
      return (fipsD ?? []).filter((f) => !f.port_id && net && f.floating_network_id === net);
    };
    return { children, subnetMap, networks: indexBy(networksD), memberSubnets, memberCandidates, memberTargets, portLabel, vmOfAddress, fipsOnVip, freeFipsForVip, poolLb };
  }, [lbsD, listenersD, poolsD, hmsD, portsD, subnetsD, networksD, routersD, fipsD, vmsById]);
  return { ...derived, lbs, listeners, pools, hms, ports, subnets, fips, vms };
}

export type LbCtx = ReturnType<typeof useLbCtx>;

/** Health monitor type of a pool protocol, or why there can be none. */
export function hmTypeFor(protocol: string, ipVersion: number | undefined): { type?: 'TCP' | 'UDP-CONNECT'; reason?: 'lb.hmSctp' | 'lb.hmIpv6' } {
  if (ipVersion === 6) return { reason: 'lb.hmIpv6' };
  if (protocol === 'TCP') return { type: 'TCP' };
  if (protocol === 'UDP') return { type: 'UDP-CONNECT' };
  return { reason: 'lb.hmSctp' };
}
