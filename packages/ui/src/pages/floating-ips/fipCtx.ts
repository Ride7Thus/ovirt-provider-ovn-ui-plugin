import { useMemo } from 'react';
import { parseIp, portIps, portIpv4s, type FloatingIp, type Port } from '@ovn-ui/shared';
import { isServicePort, LB_VIP, useLoadBalancers, useVms } from '../../app/data';
import { useRouterInfo } from '../routers/routerCtx';

/**
 * Ports a floating IP of network `networkId` can be associated with: an
 * oVirt port or load balancer VIP with an IPv4 address whose subnet is
 * connected to a router whose external gateway is on that network, and with
 * an IPv4 address without a floating IP (one floating IP per fixed IP).
 */
export function useFipCandidates() {
  const r = useRouterInfo();
  const vms = useVms();
  const lbs = useLoadBalancers();
  return useMemo(() => {
    const lbByPort = new Map((lbs.data ?? []).map((lb) => [lb.vip_port_id, lb]));
    const routers = new Map((r.routers.data ?? []).map((x) => [x.id, x]));
    /** The IPv4 addresses of a port, each with the floating IP (other than `current`) it already has. */
    const addresses = (p: Port, current?: FloatingIp): { ip: string; fip?: FloatingIp }[] =>
      portIpv4s(p).map((ip) => ({ ip, fip: (r.fips.data ?? []).find((f) => f.port_id === p.id && f.id !== current?.id && f.fixed_ip_address === ip) }));
    const eligible = (networkId: string, current?: FloatingIp): Port[] =>
      (r.ports.data ?? []).filter((p) => {
        if (isServicePort(p) && p.device_owner !== LB_VIP) return false;
        const f = p.fixed_ips.find((x) => parseIp(x.ip_address)?.version === 4);
        if (!f?.subnet_id) return false;
        const rid = r.subnetRouter.get(f.subnet_id);
        if (!rid || routers.get(rid)?.external_gateway_info?.network_id !== networkId) return false;
        return addresses(p, current).some((a) => !a.fip);
      });
    /** Label of the port a FIP is associated with: "VM / nic (ip)". */
    const target = (f: FloatingIp): string => {
      if (!f.port_id) return '';
      const lb = lbByPort.get(f.port_id);
      if (lb) return `LB ${lb.name} VIP (${f.fixed_ip_address})`;
      const vm = vms.byId.get(f.port_details.device_id ?? '');
      return `${vm ? `${vm.name} / ` : ''}${f.port_details.name || f.port_id.slice(0, 8)} (${f.fixed_ip_address})`;
    };
    const portLabel = (p: Port): string => {
      const lb = lbByPort.get(p.id);
      if (lb) return `LB ${lb.name} VIP — ${p.fixed_ips[0]?.ip_address ?? ''} (${r.nets.get(p.network_id)?.name ?? ''})`;
      const vm = vms.byId.get(p.device_id ?? '');
      return `${vm ? `${vm.name} / ` : ''}${p.name || p.id.slice(0, 8)} — ${portIps(p).join(', ')} (${r.nets.get(p.network_id)?.name ?? ''})`;
    };
    /** networks a FIP can be allocated from: an IPv4 subnet; router gateway networks first */
    const gatewayNets = new Set((r.routers.data ?? []).map((x) => x.external_gateway_info?.network_id).filter(Boolean) as string[]);
    const networks = (r.networks.data ?? [])
      .map((n) => ({ network: n, subnet: (r.subnets.data ?? []).find((s) => s.network_id === n.id && s.ip_version === 4) }))
      .filter((x) => x.subnet)
      .sort((a, b) => Number(gatewayNets.has(b.network.id)) - Number(gatewayNets.has(a.network.id)) || a.network.name.localeCompare(b.network.name));
    return { eligible, addresses, target, portLabel, networks, gatewayNets, routerInfo: r, vms };
  }, [r, vms, lbs.data]);
}
