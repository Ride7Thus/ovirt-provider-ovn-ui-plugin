import { useMemo } from 'react';
import { ApiError, type Api, type FloatingIp, type Network, type Port, type Router, type RouterUpdate, type Subnet } from '@ovn-ui/shared';
import { indexBy, ROUTER_GATEWAY, routerInterfaces, useFloatingIps, useNetworks, usePorts, useRouters, useSubnets } from '../../app/data';

export interface RouterInterfaceInfo {
  port: Port;
  subnet?: Subnet;
  network?: Network;
  ip: string | null;
  /** created by add_router_interface with a port_id (the port has a user name) */
  byPort: boolean;
}

export interface RouterInfo {
  interfaces: RouterInterfaceInfo[];
  gatewayPort?: Port;
  gatewayNetwork?: Network;
  gatewaySubnet?: Subnet;
  fips: FloatingIp[];
}

/** Router id -> interfaces, gateway and floating IPs, derived from the port/FIP lists. */
export function useRouterInfo() {
  const routers = useRouters();
  const ports = usePorts();
  const fips = useFloatingIps();
  const networks = useNetworks();
  const subnets = useSubnets();
  const info = useMemo(() => {
    const nets = indexBy(networks.data);
    const subs = indexBy(subnets.data);
    const m = new Map<string, RouterInfo>();
    const get = (id: string) => {
      let v = m.get(id);
      if (!v) m.set(id, (v = { interfaces: [], fips: [] }));
      return v;
    };
    for (const r of routers.data ?? []) get(r.id);
    for (const i of routerInterfaces(ports.data)) {
      get(i.routerId).interfaces.push({
        port: i.port,
        subnet: i.subnetId ? subs.get(i.subnetId) : undefined,
        network: nets.get(i.networkId),
        ip: i.ip,
        byPort: i.port.name !== 'router_port',
      });
    }
    for (const p of ports.data ?? []) {
      if (p.device_owner === ROUTER_GATEWAY && p.device_id) get(p.device_id).gatewayPort = p;
    }
    for (const r of routers.data ?? []) {
      const gw = r.external_gateway_info;
      if (gw) {
        get(r.id).gatewayNetwork = nets.get(gw.network_id);
        get(r.id).gatewaySubnet = gw.external_fixed_ips[0]?.subnet_id ? subs.get(gw.external_fixed_ips[0].subnet_id) : undefined;
      }
    }
    for (const f of fips.data ?? []) if (f.router_id) get(f.router_id).fips.push(f);
    /** subnet id -> router id */
    const subnetRouter = new Map<string, string>();
    for (const [rid, v] of m) for (const i of v.interfaces) if (i.subnet) subnetRouter.set(i.subnet.id, rid);
    return { byRouter: m, subnetRouter, nets, subs };
  }, [routers.data, ports.data, fips.data, networks.data, subnets.data]);
  return { ...info, routers, ports, fips, networks, subnets };
}

/**
 * Renaming a router makes the provider lose it until it restarts
 * (provider-issues #13): the UI does not offer renames while this is false.
 */
export const ROUTER_RENAME_SUPPORTED = false;

/**
 * ACTIVE/INACTIVE from admin_state_up: the provider's own "status" is wrong
 * for disabled routers (provider-issues #14).
 */
export function routerStatus(r: Pick<Router, 'admin_state_up'>): 'ACTIVE' | 'INACTIVE' {
  return r.admin_state_up ? 'ACTIVE' : 'INACTIVE';
}

/**
 * Body of PUT /routers/{id}. The provider sets admin_state_up to true when it
 * is left out, so it is always sent with the current value.
 */
export function routerPut(r: Router, change: Partial<RouterUpdate> = {}): RouterUpdate {
  return { ...change, name: change.name ?? r.name, admin_state_up: change.admin_state_up ?? r.admin_state_up };
}

/**
 * PUT /routers/{id}. A rename is applied but answered with 404 by the
 * provider (provider-issues #13): read the router back and accept the result
 * when it exists.
 */
export async function putRouter(api: Api, id: string, body: RouterUpdate): Promise<Router> {
  try {
    return (await api.network.PUT('/routers/{router_id}', { params: { path: { router_id: id } }, body: { router: body } })).data!.router as Router;
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
    const again = await api.network.GET('/routers/{router_id}', { params: { path: { router_id: id } } }).catch(() => null);
    if (!again?.data) throw e;
    return again.data.router as Router;
  }
}
