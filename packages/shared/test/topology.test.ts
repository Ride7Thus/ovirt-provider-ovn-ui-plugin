// buildTopology and the subgraphs, on the graph of the seeded mock provider:
// the same data the UI sees.
import { beforeAll, describe, expect, it } from 'vitest';
import { buildMock } from '../../mock-provider/src/server';
import { buildTopology, networkSubgraph, nodeId, pathToOutside, routerSubgraph, type Topology } from '../src/topology';
import type { Network, Port } from '../src/types';

let topo: Topology;
beforeAll(async () => {
  const app = buildMock();
  const token = (await app.inject({ method: 'POST', url: '/__mock/sessions', payload: { scenario: 'default' } })).json().token;
  const get = async (url: string) => (await app.inject({ method: 'GET', url, headers: { 'x-auth-token': token, authorization: `Bearer ${token}` } })).json();
  const lbs = (await get('/lb/v2/lbaas/loadbalancers')).loadbalancers;
  const members = [];
  for (const lb of lbs) {
    const tree = (await get(`/lb/v2/lbaas/loadbalancers/${lb.id}/status`)).statuses.loadbalancer;
    for (const p of tree.pools) for (const m of p.members) members.push({ lbId: lb.id, address: m.address, protocolPort: m.protocol_port, status: m.operating_status });
  }
  topo = buildTopology({
    networks: (await get('/network/v2.0/networks')).networks,
    subnets: (await get('/network/v2.0/subnets')).subnets,
    ports: (await get('/network/v2.0/ports')).ports,
    routers: (await get('/network/v2.0/routers')).routers,
    floatingips: (await get('/network/v2.0/floatingips')).floatingips,
    loadbalancers: lbs,
    members,
    vms: await Promise.all(
      (await get('/engine/ovirt-engine/api/vms')).vm.map(async (v: any) => ({
        id: v.id,
        name: v.name,
        status: v.status,
        nics: (await get(`/engine/ovirt-engine/api/vms/${v.id}/nics`)).nic.map((n: any) => n.id),
      })),
    ),
  });
});

const node = (label: string) => topo.nodes.find((n) => n.label === label)!;

describe('buildTopology', () => {
  it('classifies networks, routers, VMs, load balancers and floating IPs', () => {
    expect(node('external-flat').kind).toBe('external');
    expect(node('public-vlan100').kind).toBe('external');
    expect(node('web-tier').kind).toBe('switch');
    expect(node('staging').state).toBe('warn');
    expect(node('edge-router').kind).toBe('router');
    expect(node('lab-router').state).toBe('down');
    expect(node('app-01').kind).toBe('vm');
    expect(node('lab-02').state).toBe('down');
    expect(node('db-lb').state).toBe('warn');
    expect(node('reserved-vip').kind).toBe('port');
    expect(node('203.0.113.99').sub).toBe('free');
    expect(topo.nodes.some((n) => n.label === 'router_port' || n.label.startsWith('octavia-lb-'))).toBe(false);
  });

  it('connects them', () => {
    const app01 = node('app-01').id;
    expect(topo.edges.filter((e) => e.kind === 'nic' && e.target === app01)).toHaveLength(2);
    const fip = node('198.51.100.50').id;
    expect(topo.edges.find((e) => e.kind === 'fip-target' && e.source === fip)?.target).toBe(node('db-lb').id);
    const legacy = topo.edges.filter((e) => e.kind === 'member' && e.source === node('db-lb').id);
    expect(legacy.length).toBe(2);
    expect(topo.edges.find((e) => e.kind === 'gateway' && e.target === node('edge-router').id)?.label).toBe('203.0.113.10');
  });

  it('finds the way of a VM to the outside', () => {
    const p = pathToOutside(topo, node('web-01').id);
    expect(p.nodes.has(node('web-tier').id)).toBe(true);
    expect(p.nodes.has(node('edge-router').id)).toBe(true);
    expect(p.nodes.has(node('external-flat').id)).toBe(true);
    expect(p.nodes.has(node('db-tier').id)).toBe(false);
  });

  it('cuts the subgraph of one router', () => {
    const r = routerSubgraph(topo, nodeId.router(node('core-router').ref));
    expect(r.has(node('db-01').id)).toBe(true);
    expect(r.has(node('public-vlan100').id)).toBe(true);
    expect(r.has(node('web-01').id)).toBe(false);
  });

  it('cuts the subgraph of one network', () => {
    const n = networkSubgraph(topo, node('web-tier').id);
    expect(n.has(node('web-01').id)).toBe(true);
    expect(n.has(node('edge-router').id)).toBe(true);
    expect(n.has(node('external-flat').id)).toBe(true);
    expect(n.has(node('db-tier').id)).toBe(false);
    expect(n.has(node('db-01').id)).toBe(false);
    const fips = topo.edges.filter((e) => e.kind === 'fip-target' && e.target === node('web-01').id).map((e) => e.source);
    for (const f of fips) expect(n.has(f)).toBe(true);
  });
});

describe('a port with several fixed IPs', () => {
  it('labels its link with the first address and the count, and is found by any address', () => {
    const net = { id: 'n1', name: 'net', admin_state_up: true, status: 'ACTIVE', tenant_id: 't', mtu: 1442, port_security_enabled: false } as unknown as Network;
    const port = {
      id: 'p1',
      name: 'multi',
      network_id: 'n1',
      status: 'ACTIVE',
      fixed_ips: [
        { ip_address: '10.0.0.10', subnet_id: 's1' },
        { ip_address: '10.0.0.11', subnet_id: 's1' },
        { ip_address: '10.0.0.12', subnet_id: 's1' },
      ],
    } as unknown as Port;
    const t = buildTopology({ networks: [net], subnets: [], ports: [port], routers: [], floatingips: [] });
    const n = t.nodes.find((x) => x.label === 'multi')!;
    expect(t.edges.find((e) => e.kind === 'nic' && e.target === n.id)?.label).toBe('10.0.0.10 +2');
    expect(n.search).toContain('10.0.0.12');
  });
});
