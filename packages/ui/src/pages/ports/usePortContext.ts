import { useMemo } from 'react';
import type { FloatingIp } from '@ovn-ui/shared';
import { indexBy, useFloatingIps, useNetworks, useRouters, useSecurityGroups, useSubnets, useVms } from '../../app/data';
import type { OwnerCtx } from '../../app/describe';

/** Everything needed to describe ports: VMs, routers, FIPs, networks, subnets, SGs. */
export function usePortContext() {
  const vms = useVms();
  const routers = useRouters();
  const fips = useFloatingIps();
  const networks = useNetworks();
  const subnets = useSubnets();
  const sgs = useSecurityGroups();
  return useMemo(() => {
    const owner: OwnerCtx = { vms: vms.byId, routers: indexBy(routers.data), fips: indexBy(fips.data), networks: indexBy(networks.data) };
    const fipsByPort = new Map<string, FloatingIp[]>();
    for (const f of fips.data ?? []) if (f.port_id) fipsByPort.set(f.port_id, [...(fipsByPort.get(f.port_id) ?? []), f]);
    return {
      owner,
      networks: indexBy(networks.data),
      subnets: indexBy(subnets.data),
      sgs: indexBy(sgs.data),
      /** Floating IPs of a port: one per fixed IP, so several on a port with several addresses. */
      fipsByPort,
      vmsLoaded: vms.isSuccess,
    };
  }, [vms.byId, vms.isSuccess, routers.data, fips.data, networks.data, subnets.data, sgs.data]);
}

export type PortContext = ReturnType<typeof usePortContext>;
