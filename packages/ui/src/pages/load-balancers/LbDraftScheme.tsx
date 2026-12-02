// Review step of the LB wizard as a scheme: the load balancer about to be
// created on its VIP network and its members (VMs/ports), drawn like the
// topology.
import { useMemo } from 'react';
import { buildTopology, nodeId, type LoadBalancer, type LoadBalancerCreate } from '@ovn-ui/shared';
import { useNetworks } from '../../app/data';
import { useT } from '../../i18n';
import { TopologyGraph } from '../topology/TopologyGraph';
import type { LbCtx } from './lbCtx';

const DRAFT = 'draft';

export function LbDraftScheme({ body, ctx }: { body: LoadBalancerCreate; ctx: LbCtx }) {
  const { t } = useT();
  const networks = useNetworks();
  const subnet = ctx.subnetMap.get(body.vip_subnet_id ?? '');
  const key = JSON.stringify(body);
  const view = useMemo(() => {
    if (!subnet || !networks.data) return undefined;
    const listener = body.listeners?.[0];
    const pool = listener?.default_pool;
    const hm = pool && 'healthmonitor' in pool ? pool.healthmonitor : undefined;
    const lb = {
      id: DRAFT,
      name: body.name || t('lb.wizNew'),
      vip_address: body.vip_address || t('lb.vipAutoShort'),
      vip_network_id: subnet.network_id,
      vip_port_id: '',
      operating_status: 'OFFLINE',
    } as unknown as LoadBalancer;
    const topo = buildTopology({
      networks: networks.data,
      subnets: ctx.subnets.data ?? [],
      ports: ctx.ports.data ?? [],
      routers: [],
      floatingips: [],
      loadbalancers: [lb],
      members: (pool?.members ?? []).map((m) => ({ lbId: DRAFT, address: m.address, protocolPort: m.protocol_port, status: 'NO_MONITOR' })),
      vms: ctx.vms.data ?? [],
    });
    const lbNode = topo.nodes.find((n) => n.id === nodeId.lb(DRAFT))!;
    lbNode.state = 'unknown';
    lbNode.sub = [
      `VIP ${lb.vip_address}`,
      listener ? `${listener.protocol}:${listener.protocol_port}${pool ? ` → :${pool.members?.[0]?.protocol_port ?? '—'}` : ''}` : undefined,
      hm ? `HM ${hm.type}` : undefined,
    ]
      .filter(Boolean)
      .join('\n');
    // the VIP network, the LB, its members and the networks they are on
    const keep = new Set([lbNode.id, nodeId.network(subnet.network_id)]);
    for (const e of topo.edges) if (e.kind === 'member' && e.source === lbNode.id) keep.add(e.target);
    for (const e of topo.edges) if (e.kind === 'nic' && keep.has(e.target)) keep.add(e.source);
    const hidden = new Set(topo.nodes.filter((n) => !keep.has(n.id)).map((n) => n.id));
    return { topo, hidden };
    // key stands for body
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, subnet, networks.data, ctx.subnets.data, ctx.ports.data, ctx.vms.data, t]);

  if (!view) return null;
  return (
    <div data-testid="wiz-review-scheme" className="ovn-wiz-scheme">
      <TopologyGraph topology={view.topo} hidden={view.hidden} compact height={340} />
    </div>
  );
}
