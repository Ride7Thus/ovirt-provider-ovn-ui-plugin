import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import { buildTopology, type LbMember } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { useCapabilities } from '../../app/capabilities';
import { lbKeys, useFloatingIps, useLoadBalancers, useNetworks, usePorts, useRouters, useSubnets, useVms } from '../../app/data';

/** All resources -> topology graph. Members of load balancers come from their status trees. */
export function useTopology() {
  const api = useApi();
  const caps = useCapabilities();
  const networks = useNetworks();
  const subnets = useSubnets();
  const ports = usePorts();
  const routers = useRouters();
  const fips = useFloatingIps();
  const vms = useVms();
  const lbsQ = useLoadBalancers();
  const lbOn = caps.data?.lb === true;
  const lbs = useMemo(() => (lbOn ? (lbsQ.data ?? []) : []), [lbOn, lbsQ.data]);
  const trees = useQueries({
    queries: lbs.map((lb) => ({
      queryKey: [...lbKeys.loadbalancers, lb.id, 'status'],
      queryFn: async () => (await api.lb.GET('/lbaas/loadbalancers/{loadbalancer_id}/status', { params: { path: { loadbalancer_id: lb.id } } })).data!,
    })),
  });
  const treeData = trees.map((q) => q.data);
  const treesKey = JSON.stringify(treeData);
  const members = useMemo(() => {
    const out: LbMember[] = [];
    treeData.forEach((tree, i) => {
       
      const root = tree?.statuses.loadbalancer as any;
      if (!root) return;
       
      for (const p of root.pools ?? []) for (const m of p.members ?? []) out.push({ lbId: lbs[i].id, address: m.address, protocolPort: m.protocol_port, status: m.operating_status });
    });
    return out;
    // treesKey stands for treeData's content
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treesKey, lbs]);

  const ready = networks.isSuccess && subnets.isSuccess && ports.isSuccess && routers.isSuccess && fips.isSuccess && (!lbOn || (lbsQ.isSuccess && trees.every((q) => !q.isLoading))) && !vms.isLoading && !caps.isLoading;
  const topology = useMemo(
    () =>
      ready
        ? buildTopology({
            networks: networks.data!,
            subnets: subnets.data!,
            ports: ports.data!,
            routers: routers.data!,
            floatingips: fips.data!,
            loadbalancers: lbs,
            members,
            vms: vms.data ?? [],
          })
        : undefined,
    [ready, networks.data, subnets.data, ports.data, routers.data, fips.data, lbs, members, vms.data],
  );
  const error = networks.error ?? ports.error ?? routers.error ?? subnets.error ?? fips.error;
  return { topology, error, resources: { networks: networks.data, subnets: subnets.data, ports: ports.data, routers: routers.data, fips: fips.data, lbs, vms: vms.byId } };
}
