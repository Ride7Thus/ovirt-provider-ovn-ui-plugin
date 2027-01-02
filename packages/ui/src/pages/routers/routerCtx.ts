import { useMemo } from 'react';
import {
  mergeRoutes,
  routerLinks,
  withoutRoutes,
  type Api,
  type FloatingIp,
  type Network,
  type Port,
  type Route,
  type Router,
  type RouterLink,
  type RouterUpdate,
  type Subnet,
} from '@ovn-ui/shared';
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
 * ACTIVE/INACTIVE from admin_state_up (the provider's "status" agrees since
 * provider-issues #14 was fixed; older providers report it wrongly).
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

/** PUT /routers/{id}, returning the router. */
export async function putRouter(api: Api, id: string, body: RouterUpdate): Promise<Router> {
  return (await api.network.PUT('/routers/{router_id}', { params: { path: { router_id: id } }, body: { router: body } })).data!.router as Router;
}

/**
 * Adds or removes routes of a router. With extraroute-atomic (`atomic`) the
 * provider changes them (add_extraroutes, remove_extraroutes), so concurrent
 * changes are not lost; otherwise the current router is read and all its
 * routes are PUT.
 */
export async function changeRoutes(api: Api, routerId: string, change: 'add' | 'remove', routes: Route[], atomic: boolean): Promise<Router> {
  const path = { params: { path: { router_id: routerId } }, body: { router: { routes } } };
  if (atomic) {
    const res = change === 'add' ? await api.network.PUT('/routers/{router_id}/add_extraroutes', path) : await api.network.PUT('/routers/{router_id}/remove_extraroutes', path);
    return res.data!.router as Router;
  }
  const current = (await api.network.GET('/routers/{router_id}', { params: { path: { router_id: routerId } } })).data!.router as Router;
  const next = change === 'add' ? mergeRoutes(current.routes, routes) : withoutRoutes(current.routes, routes);
  return await putRouter(api, routerId, routerPut(current, { routes: next }));
}

/** The routers a router shares a subnet with (transit networks), from the lists. */
export function useRouterLinks(routerId: string | undefined): RouterLink[] {
  const ctx = useRouterInfo();
  return useMemo(
    () =>
      routerId
        ? routerLinks(routerId, { routers: ctx.routers.data ?? [], ports: ctx.ports.data ?? [], subnets: ctx.subnets.data ?? [], networks: ctx.networks.data ?? [] })
        : [],
    [routerId, ctx.routers.data, ctx.ports.data, ctx.subnets.data, ctx.networks.data],
  );
}
