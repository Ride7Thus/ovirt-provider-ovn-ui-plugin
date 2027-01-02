// Router links on the seeded mock provider, with edge-router and core-router
// linked through a transit network the way the UI links them.
import { beforeAll, describe, expect, it } from 'vitest';
import { buildMock } from '../../mock-provider/src/server';
import {
  attachedSubnets,
  freeTransitCidr,
  mergeRoutes,
  normalizeRoute,
  nthAddress,
  proposeLinkRoutes,
  routerLinks,
  routesVia,
  sameRoute,
  withoutRoutes,
  type LinkInput,
} from '../src/links';
import { cidrsOverlap, parseCidr } from '../src/ip';

const app = buildMock();
let token = '';
const call = async (method: string, url: string, body?: unknown) => {
  const r = await app.inject({ method: method as 'GET', url: `/network/v2.0${url}`, headers: { 'x-auth-token': token, 'content-type': 'application/json' }, payload: body === undefined ? undefined : JSON.stringify(body) });
  return r.body ? r.json() : undefined;
};
const input = async (): Promise<LinkInput> => ({
  routers: (await call('GET', '/routers')).routers,
  ports: (await call('GET', '/ports')).ports,
  subnets: (await call('GET', '/subnets')).subnets,
  networks: (await call('GET', '/networks')).networks,
});
const id = (i: LinkInput, name: string) => i.routers.find((r) => r.name === name)!.id;

beforeAll(async () => {
  token = (await app.inject({ method: 'POST', url: '/__mock/sessions', payload: { scenario: 'default' } })).json().token;
});

describe('route sets', () => {
  it('compare routes as the provider stores them', () => {
    expect(normalizeRoute({ destination: 'FD00:5::0/64', nexthop: 'FD00::0001' })).toEqual({ destination: 'fd00:5::/64', nexthop: 'fd00::1' });
    expect(normalizeRoute({ destination: '10.0.0.5', nexthop: '10.0.0.1' }).destination).toBe('10.0.0.5/32');
    expect(sameRoute({ destination: '10.0.0.5', nexthop: '10.0.0.1' }, { destination: '10.0.0.5/32', nexthop: '10.0.0.1' })).toBe(true);
    const a = { destination: '10.1.0.0/24', nexthop: '10.9.0.2' };
    const b = { destination: '10.1.0.0/24', nexthop: '10.9.0.3' };
    expect(mergeRoutes([a], [a, b])).toEqual([a, b]);
    expect(withoutRoutes([a, b], [{ ...a }])).toEqual([b]);
    expect(routesVia([a, b], '10.9.0.3')).toEqual([b]);
  });

  it('CIDR helpers', () => {
    expect(cidrsOverlap(parseCidr('10.0.0.0/8')!, parseCidr('10.1.2.0/24')!)).toBe(true);
    expect(cidrsOverlap(parseCidr('10.0.0.0/29')!, parseCidr('10.0.0.8/29')!)).toBe(false);
    expect(freeTransitCidr(['10.255.0.0/29', '10.255.0.12/30'])).toBe('10.255.0.16/29');
    expect(freeTransitCidr([], '10.255.0.0/16', 29)).toBe('10.255.0.0/29');
    expect(freeTransitCidr(['10.255.0.0/16'])).toBeNull();
    expect(nthAddress('10.255.0.8/29', 2)).toBe('10.255.0.10');
    expect(nthAddress('10.255.0.8/29', 8)).toBeNull();
  });
});

describe('router links', () => {
  it('proposes routes to the subnets behind the other router', async () => {
    const i = await input();
    const edge = id(i, 'edge-router');
    const core = id(i, 'core-router');
    const lab = id(i, 'lab-router');
    expect(attachedSubnets(edge, i).map((s) => s.cidr).sort()).toEqual(['10.10.1.0/24', '10.10.2.0/24']);
    const p = proposeLinkRoutes({ id: edge, ip: '10.255.0.1' }, { id: core, ip: '10.255.0.2' }, '10.255.0.0/29', i);
    expect(p.map((x) => [x.routerId === edge ? 'edge' : 'core', x.route.destination, x.route.nexthop, x.skip])).toEqual([
      ['edge', '10.10.3.0/24', '10.255.0.2', undefined],
      ['core', '10.10.1.0/24', '10.255.0.1', undefined],
      ['core', '10.10.2.0/24', '10.255.0.1', undefined],
    ]);
    const v6 = proposeLinkRoutes({ id: edge, ip: '10.255.0.1' }, { id: lab, ip: '10.255.0.2' }, '10.255.0.0/29', i);
    expect(v6.find((x) => x.routerId === edge)?.skip).toBe('version');
    const inTransit = proposeLinkRoutes({ id: edge, ip: '10.10.3.1' }, { id: core, ip: '10.10.3.2' }, '10.10.3.0/24', i);
    expect(inTransit.map((x) => x.route.destination)).toEqual(['10.10.1.0/24', '10.10.2.0/24']);
    const coreSubnet = i.subnets.find((s) => s.cidr === '10.10.3.0/24')!;
    const corePort = i.ports.find((p) => p.device_id === core && p.fixed_ips[0]?.subnet_id === coreSubnet.id)!;
    const withOverlap: LinkInput = {
      ...i,
      subnets: [...i.subnets, { ...coreSubnet, id: 'half', cidr: '10.10.1.128/25' }],
      ports: [...i.ports, { ...corePort, id: 'half-port', fixed_ips: [{ subnet_id: 'half', ip_address: '10.10.1.129' }] }],
    };
    const overlap = proposeLinkRoutes({ id: edge, ip: '10.255.0.1' }, { id: core, ip: '10.255.0.2' }, '10.255.0.0/29', withOverlap);
    expect(overlap.find((x) => x.route.destination === '10.10.1.128/25')?.skip).toBe('overlap');
  });

  it('finds the link through the transit network and the routes over it', async () => {
    const before = await input();
    const edge = id(before, 'edge-router');
    const core = id(before, 'core-router');
    expect(routerLinks(edge, before)).toEqual([]);
    const net = (await call('POST', '/networks', { network: { name: 'transit' } })).network;
    const sub = (await call('POST', '/subnets', { subnet: { network_id: net.id, cidr: '10.255.0.0/29', ip_version: 4, gateway_ip: '10.255.0.1' } })).subnet;
    await call('PUT', `/routers/${edge}/add_router_interface`, { subnet_id: sub.id });
    const port = (await call('POST', '/ports', { port: { network_id: net.id, name: 'core-transit', fixed_ips: [{ subnet_id: sub.id, ip_address: '10.255.0.2' }] } })).port;
    expect((await call('PUT', `/routers/${core}/add_router_interface`, { subnet_id: sub.id })).error.message).toBe(
      `Can not add subnet ${sub.id} to router ${core}. Subnet is already connected to router ${edge}`,
    );
    await call('PUT', `/routers/${core}/add_router_interface`, { port_id: port.id });
    const second = (await call('POST', '/ports', { port: { network_id: net.id, fixed_ips: [{ subnet_id: sub.id, ip_address: '10.255.0.3' }] } })).port;
    expect((await call('PUT', `/routers/${core}/add_router_interface`, { port_id: second.id })).error.message).toBe(`Bad router request: Router already has a port on subnet ${sub.id}`);
    await call('DELETE', `/ports/${second.id}`);
    await call('PUT', `/routers/${edge}/add_extraroutes`, { router: { routes: [{ destination: '10.10.3.0/24', nexthop: '10.255.0.2' }] } });
    await call('PUT', `/routers/${core}/add_extraroutes`, { router: { routes: [{ destination: '10.10.1.0/24', nexthop: '10.255.0.1' }] } });

    const i = await input();
    const [link] = routerLinks(edge, i);
    expect([link.peer.name, link.localIp, link.peerIp, link.transit, link.network?.name]).toEqual(['core-router', '10.255.0.1', '10.255.0.2', true, 'transit']);
    expect(link.routesOut).toEqual([{ destination: '10.10.3.0/24', nexthop: '10.255.0.2' }]);
    expect(link.routesIn).toEqual([{ destination: '10.10.1.0/24', nexthop: '10.255.0.1' }]);
    expect(routerLinks(core, i).map((l) => [l.peer.name, l.localIp])).toEqual([['edge-router', '10.255.0.2']]);

    const p = proposeLinkRoutes({ id: edge, ip: '10.255.0.1' }, { id: core, ip: '10.255.0.2' }, '10.255.0.0/29', i);
    expect(p.map((x) => [x.route.destination, x.skip])).toEqual([
      ['10.10.3.0/24', 'exists'],
      ['10.10.1.0/24', 'exists'],
      ['10.10.2.0/24', undefined],
    ]);

    await call('POST', '/ports', { port: { network_id: net.id, name: 'vm-on-transit' } });
    expect(routerLinks(edge, await input())[0].transit).toBe(false);
  });
});
