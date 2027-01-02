import { describe, expect, it, beforeAll } from 'vitest';
import { buildMock } from '../src/server';

const app = buildMock();
let token = '';
const H = () => ({ 'x-auth-token': token, 'content-type': 'application/json' });

async function req(method: string, url: string, body?: unknown) {
  const r = await app.inject({ method: method as 'GET', url, headers: H(), payload: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.statusCode, body: r.body ? r.json() : undefined };
}

beforeAll(async () => {
  const r = await app.inject({ method: 'POST', url: '/__mock/sessions', payload: { scenario: 'default' } });
  token = r.json().token;
});

describe('mock provider', () => {
  it('rejects requests without token', async () => {
    const r = await app.inject({ method: 'GET', url: '/network/v2.0/networks' });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.title).toBe('Forbidden');
  });

  it('serves the seeded default scenario within the contract', async () => {
    for (const p of ['networks', 'subnets', 'ports', 'routers', 'floatingips', 'security-groups', 'security-group-rules']) {
      const r = await req('GET', `/network/v2.0/${p}`);
      expect(r.status, p).toBe(200);
    }
    const nets = (await req('GET', '/network/v2.0/networks')).body.networks;
    expect(nets.map((n: { name: string }) => n.name)).toContain('web-tier');
    const calls = (await app.inject({ method: 'GET', url: '/__mock/calls' })).json();
    expect(calls.violations).toEqual([]);
  });

  it('the metadata port of a network takes an address, as the provider', async () => {
    const net = (await req('POST', '/network/v2.0/networks', { network: { name: 'meta-net', ovn_metadata_enabled: true } })).body.network;
    expect(net.ovn_metadata_enabled).toBe(true);
    const sub = (await req('POST', '/network/v2.0/subnets', { subnet: { network_id: net.id, cidr: '10.77.0.0/24', ip_version: 4, gateway_ip: '10.77.0.1' } })).body.subnet;
    const taken = await req('POST', '/network/v2.0/ports', { port: { network_id: net.id, fixed_ips: [{ ip_address: '10.77.0.2' }] } });
    expect(taken.status).toBe(400);
    expect(taken.body.error.message).toBe(`The ip 10.77.0.2 specified is already in use on network ${net.id}`);
    const auto = (await req('POST', '/network/v2.0/ports', { port: { network_id: net.id } })).body.port;
    expect(auto.fixed_ips[0].ip_address).toBe('10.77.0.3');
    expect((await req('GET', '/network/v2.0/ports')).body.ports.some((p: { fixed_ips: { ip_address: string }[] }) => p.fixed_ips[0]?.ip_address === '10.77.0.2')).toBe(false);
    const vip = await req('POST', '/lb/v2/lbaas/loadbalancers', { loadbalancer: { vip_subnet_id: sub.id, vip_address: '10.77.0.2' } });
    expect(vip.status).toBe(409);
    expect(vip.body.error.message).toBe(`IP address 10.77.0.2 is already allocated in network ${net.id}`);

    const phys = await req('PUT', `/network/v2.0/networks/${net.id}`, { network: { 'provider:network_type': 'flat', 'provider:physical_network': 'physnet1' } });
    expect(phys.status).toBe(400);
    await req('PUT', `/network/v2.0/networks/${net.id}`, { network: { ovn_metadata_enabled: false } });
    expect((await req('POST', '/network/v2.0/ports', { port: { network_id: net.id, fixed_ips: [{ ip_address: '10.77.0.2' }] } })).status).toBe(201);
  });

  it('provider 1.3.1: port status apart from admin_state_up, router gateway by PUT, reserved group names, LB faults', async () => {
    const ports = (await req('GET', '/network/v2.0/ports')).body.ports;
    const web01 = ports.find((p: { device_owner?: string; name: string; fixed_ips: { ip_address: string }[] }) => p.fixed_ips[0]?.ip_address === '10.10.1.2');
    expect([web01.admin_state_up, web01.status, web01.description]).toEqual([true, 'ACTIVE', '']);
    const off = (await req('PUT', `/network/v2.0/ports/${web01.id}`, { port: { admin_state_up: false } })).body.port;
    expect([off.admin_state_up, off.status]).toEqual([false, 'DOWN']);
    const routerPort = ports.find((p: { device_owner?: string }) => p.device_owner === 'network:router_interface');
    expect([routerPort.status, routerPort.mac_address]).toEqual(['ACTIVE', 'router']);

    const net = (await req('POST', '/network/v2.0/networks', { network: { name: 'late-subnet' } })).body.network;
    expect([net.admin_state_up, net['router:external'], net.description]).toEqual([true, false, '']);
    const early = (await req('POST', '/network/v2.0/ports', { port: { network_id: net.id, name: 'early' } })).body.port;
    expect([early.fixed_ips, early.status]).toEqual([[], 'DOWN']);
    await req('POST', '/network/v2.0/subnets', { subnet: { network_id: net.id, cidr: '10.88.0.0/24', ip_version: 4, gateway_ip: '10.88.0.1' } });
    expect((await req('GET', `/network/v2.0/ports/${early.id}`)).body.port.fixed_ips[0].ip_address).toBe('10.88.0.2');

    const routers = (await req('GET', '/network/v2.0/routers')).body.routers;
    const lab = routers.find((r: { name: string }) => r.name === 'lab-router');
    const ext = (await req('GET', '/network/v2.0/networks?name=external-flat')).body.networks[0];
    await req('PUT', `/network/v2.0/routers/${lab.id}`, { router: { admin_state_up: false, external_gateway_info: { network_id: ext.id } } });
    const cleared = (await req('PUT', `/network/v2.0/routers/${lab.id}`, { router: { admin_state_up: false, external_gateway_info: null } })).body.router;
    expect(cleared.external_gateway_info).toBeNull();

    expect((await req('POST', '/network/v2.0/security-groups', { security_group: { name: 'de_Fault' } })).status).toBe(409);
    const def = (await req('GET', '/network/v2.0/security-groups?name=Default')).body.security_groups[0];
    expect((await req('PUT', `/network/v2.0/security-groups/${def.id}`, { security_group: { name: 'Default', description: 'x' } })).status).toBe(409);
    expect((await req('PUT', `/network/v2.0/security-groups/${def.id}`, { security_group: { description: 'x' } })).status).toBe(200);

    const fault = await req('GET', '/lb/v2/lbaas/loadbalancers/00000000-0000-4000-8000-000000000000');
    expect(fault.status).toBe(404);
    expect(fault.body.faultcode).toBe('Client');
    expect(fault.body.faultstring).toBe(fault.body.error.message);
    const calls = (await app.inject({ method: 'GET', url: '/__mock/calls' })).json();
    expect(calls.violations).toEqual([]);
  });

  it('several fixed IPs on a port and floating IPs on one of them, as the provider', async () => {
    const nets = (await req('GET', '/network/v2.0/networks')).body.networks as { id: string; name: string }[];
    const web = nets.find((n) => n.name === 'web-tier')!;
    const ext = nets.find((n) => n.name === 'external-flat')!;
    const lab = nets.find((n) => n.name === 'dev-lab')!;
    const ips = (p: { fixed_ips: { ip_address: string }[] }) => p.fixed_ips.map((f) => f.ip_address);
    const msg = (r: { body: { error: { message: string } } }) => r.body.error.message;
    const subnets = (await req('GET', '/network/v2.0/subnets')).body.subnets as { id: string; network_id: string }[];
    const auto = { subnet_id: subnets.find((x) => x.network_id === web.id)!.id };
    const labAuto = { subnet_id: subnets.find((x) => x.network_id === lab.id)!.id };

    const port = (await req('POST', '/network/v2.0/ports', { port: { network_id: web.id, fixed_ips: [{ ip_address: '10.10.1.200' }, auto, { ip_address: '10.10.1.201' }] } })).body.port;
    expect(ips(port)[0]).toBe('10.10.1.200');
    expect(ips(port)[2]).toBe('10.10.1.201');
    expect(ips(port)).toHaveLength(3);
    const dup = await req('POST', '/network/v2.0/ports', { port: { network_id: web.id, fixed_ips: [{ ip_address: '10.10.1.210' }, { ip_address: '10.10.1.210' }] } });
    expect([dup.status, msg(dup)]).toEqual([400, 'Duplicate IP address 10.10.1.210 in fixed_ips']);
    const taken = await req('POST', '/network/v2.0/ports', { port: { network_id: web.id, fixed_ips: [{ ip_address: '10.10.1.211' }, { ip_address: '10.10.1.201' }] } });
    expect([taken.status, msg(taken)]).toEqual([400, `The ip 10.10.1.201 specified is already in use on network ${web.id}`]);
    const stateless = await req('POST', '/network/v2.0/ports', { port: { network_id: lab.id, fixed_ips: [labAuto, labAuto] } });
    expect(stateless.status).toBe(400);

    const noChoice = await req('POST', '/network/v2.0/floatingips', { floatingip: { floating_network_id: ext.id, port_id: port.id } });
    expect([noChoice.status, msg(noChoice)]).toEqual([400, `Port ${port.id} has multiple fixed IPv4 addresses. Must provide a specific IPv4 address when assigning a floating IP`]);
    const noPort = await req('POST', '/network/v2.0/floatingips', { floatingip: { floating_network_id: ext.id, fixed_ip_address: '10.10.1.201' } });
    expect([noPort.status, msg(noPort)]).toEqual([400, 'fixed_ip_address cannot be specified without a port_id']);
    const wrong = await req('POST', '/network/v2.0/floatingips', { floatingip: { floating_network_id: ext.id, port_id: port.id, fixed_ip_address: '10.10.1.99' } });
    expect([wrong.status, msg(wrong)]).toEqual([400, `Port ${port.id} does not have fixed ip 10.10.1.99`]);
    const fip = (await req('POST', '/network/v2.0/floatingips', { floatingip: { floating_network_id: ext.id, port_id: port.id, fixed_ip_address: '10.10.1.201' } })).body.floatingip;
    expect(fip.fixed_ip_address).toBe('10.10.1.201');
    const again = await req('POST', '/network/v2.0/floatingips', { floatingip: { floating_network_id: ext.id, port_id: port.id, fixed_ip_address: '10.10.1.201' } });
    expect([again.status, msg(again)]).toEqual([409, `Fixed IP 10.10.1.201 of port ${port.id} already has floating IP ${fip.id}`]);
    const fip2 = (await req('POST', '/network/v2.0/floatingips', { floatingip: { floating_network_id: ext.id, port_id: port.id, fixed_ip_address: '10.10.1.200' } })).body.floatingip;
    const moved = await req('PUT', `/network/v2.0/floatingips/${fip2.id}`, { floatingip: { port_id: port.id, fixed_ip_address: ips(port)[1] } });
    expect(moved.body.floatingip.fixed_ip_address).toBe(ips(port)[1]);

    const drop = await req('PUT', `/network/v2.0/ports/${port.id}`, { port: { fixed_ips: [{ ip_address: '10.10.1.200' }, { ip_address: ips(port)[1] }] } });
    expect([drop.status, msg(drop)]).toEqual([400, `Cannot update the fixed_ips of the port ${port.id}, because its original fixed_ip has been associated to a floating ip`]);
    const keep = await req('PUT', `/network/v2.0/ports/${port.id}`, { port: { fixed_ips: [{ ip_address: '10.10.1.201' }, { ip_address: ips(port)[1] }, auto] } });
    expect(keep.status).toBe(200);
    expect(ips(keep.body.port).slice(0, 2)).toEqual(['10.10.1.201', ips(port)[1]]);

    const routers = (await req('GET', '/network/v2.0/routers')).body.routers as { id: string; name: string }[];
    const lab2 = routers.find((r) => r.name === 'lab-router')!;
    const attach = await req('PUT', `/network/v2.0/routers/${lab2.id}/add_router_interface`, { port_id: port.id });
    expect([attach.status, msg(attach)]).toEqual([400, `Unable to attach port ${port.id} to router ${lab2.id}: a router port can have only one fixed IP`]);
    const vip = await req('POST', '/lb/v2/lbaas/loadbalancers', { loadbalancer: { vip_port_id: port.id } });
    expect(vip.status).toBe(400);

    for (const f of [fip, fip2]) await req('DELETE', `/network/v2.0/floatingips/${f.id}`);
    expect((await req('DELETE', `/network/v2.0/ports/${port.id}`)).status).toBe(204);
    const calls = (await app.inject({ method: 'GET', url: '/__mock/calls' })).json();
    expect(calls.violations).toEqual([]);
  });

  it('provider 1.6.0: routes are pairs, changed atomically; provider-1.5 has no extraroute-atomic', async () => {
    const msg = (r: { body: { error: { message: string } } }) => r.body.error.message;
    const router = (await req('POST', '/network/v2.0/routers', { router: { name: 'ecmp' } })).body.router;
    const url = (action: string) => `/network/v2.0/routers/${router.id}/${action}`;
    const a = { destination: '10.50.0.0/24', nexthop: '10.99.0.2' };
    const b = { destination: '10.50.0.0/24', nexthop: '10.99.0.3' };
    let r = await req('PUT', url('add_extraroutes'), { router: { routes: [a, b, a] } });
    expect([r.status, r.body.router.routes]).toEqual([200, [a, b]]);
    r = await req('PUT', url('add_extraroutes'), { router: { routes: [{ destination: 'FD00:5::0/64', nexthop: 'FD00:9::0002' }, a] } });
    expect(r.body.router.routes).toEqual([a, b, { destination: 'fd00:5::/64', nexthop: 'fd00:9::2' }]);
    r = await req('PUT', url('remove_extraroutes'), { router: { routes: [a, { destination: 'fd00:5::/64', nexthop: 'fd00:9::2' }, { destination: '10.51.0.0/24', nexthop: '10.99.0.2' }] } });
    expect(r.body.router.routes).toEqual([b]);
    r = await req('PUT', url('add_extraroutes'), { router: { routes: [{ destination: '10.52.0.0/24', nexthop: 'fd00::1' }] } });
    expect([r.status, msg(r)]).toEqual([400, 'Destination 10.52.0.0/24 and nexthop fd00::1 are of different IP versions']);
    r = await req('PUT', `/network/v2.0/routers/${router.id}`, { router: { routes: [a, b, { destination: '10.60.0.5', nexthop: '10.99.0.4' }] } });
    expect(r.body.router.routes).toEqual([a, b, { destination: '10.60.0.5/32', nexthop: '10.99.0.4' }]);
    expect((await req('GET', '/network/v2.0/extensions')).body.extensions.map((x: { alias: string }) => x.alias)).toEqual(['extraroute', 'extraroute-atomic']);
    expect((await req('GET', '/network/v2.0/extensions/extraroute-atomic')).status).toBe(200);
    await req('DELETE', `/network/v2.0/routers/${router.id}`);

    const old = (await app.inject({ method: 'POST', url: '/__mock/sessions', payload: { scenario: 'provider-1.5' } })).json().token;
    const oldReq = async (method: string, path: string, body?: unknown) =>
      app.inject({ method: method as 'GET', url: path, headers: { 'x-auth-token': old, 'content-type': 'application/json' }, payload: body === undefined ? undefined : JSON.stringify(body) });
    const routers = (await oldReq('GET', '/network/v2.0/routers')).json().routers;
    expect((await oldReq('PUT', `/network/v2.0/routers/${routers[0].id}/add_extraroutes`, { router: { routes: [a] } })).statusCode).toBe(404);
    expect((await oldReq('GET', '/network/v2.0/extensions')).json().extensions.map((x: { alias: string }) => x.alias)).toEqual(['extraroute']);
    expect((await oldReq('GET', '/network/v2.0/extensions/extraroute-atomic')).statusCode).toBe(404);
    const calls = (await app.inject({ method: 'GET', url: '/__mock/calls' })).json();
    expect(calls.violations).toEqual([]);
  });

  it('enforces one subnet per network', async () => {
    const nets = (await req('GET', '/network/v2.0/networks?name=web-tier')).body.networks;
    const r = await req('POST', '/network/v2.0/subnets', { subnet: { network_id: nets[0].id, cidr: '10.99.0.0/24', ip_version: 4 } });
    expect(r.status).toBe(400);
  });

  it('flags contract violations in requests', async () => {
    const r = await req('POST', '/network/v2.0/security-groups', { security_group: { name: 'x', bogus: 1 } });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/Contract violation/);
  });

  it('dns-integration is off by default, as in the provider', async () => {
    const aliases = (await req('GET', '/network/v2.0/extensions')).body.extensions.map((e: { alias: string }) => e.alias);
    expect(aliases).not.toContain('dns-integration');
    const net = (await req('POST', '/network/v2.0/networks', { network: { name: 'no-dns', dns_domain: 'bad' } })).body.network;
    expect(net.dns_domain).toBeUndefined();
    const port = (await req('POST', '/network/v2.0/ports', { port: { network_id: net.id, dns_name: 'vm_1' } })).body.port;
    expect([port.dns_name, port.dns_assignment]).toEqual([undefined, undefined]);
  });

  it('serves dns-integration in the dns scenario, as the provider', async () => {
    const s = (await app.inject({ method: 'POST', url: '/__mock/sessions', payload: { scenario: 'dns' } })).json().token;
    const call = async (method: string, url: string, body?: unknown) => {
      const r = await app.inject({ method: method as 'GET', url, headers: { 'x-auth-token': s, 'content-type': 'application/json' }, payload: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.statusCode, body: r.body ? r.json() : undefined };
    };
    const aliases = (await call('GET', '/network/v2.0/extensions')).body.extensions.map((e: { alias: string }) => e.alias);
    expect(aliases).toContain('dns-integration');
    expect((await call('GET', '/network/v2.0/extensions/dns-integration')).status).toBe(200);
    const web = (await call('GET', '/network/v2.0/networks?name=web-tier')).body.networks[0];
    expect(web.dns_domain).toBe('prod.example.org.');
    const web01 = (await call('GET', '/network/v2.0/ports')).body.ports.find((p: { fixed_ips: { ip_address: string }[] }) => p.fixed_ips[0]?.ip_address === '10.10.1.2');
    expect(web01.dns_assignment).toEqual([{ hostname: 'web-01', ip_address: '10.10.1.2', fqdn: 'web-01.prod.example.org.' }]);

    const bad = await call('POST', '/network/v2.0/networks', { network: { name: 'd', dns_domain: 'example.org' } });
    expect([bad.status, bad.body.error.message]).toEqual([400, "Invalid input for dns_domain. Reason: 'example.org' is not a FQDN."]);
    const outside = await call('PUT', `/network/v2.0/ports/${web01.id}`, { port: { dns_name: 'x.other.org.' } });
    expect(outside.status).toBe(400);
    expect(outside.body.error.message).toMatch(/dns_domain of the network, 'prod.example.org.'/);
    const renamed = (await call('PUT', `/network/v2.0/ports/${web01.id}`, { port: { dns_name: 'WWW' } })).body.port;
    expect(renamed.dns_assignment[0].fqdn).toBe('www.prod.example.org.');

    const lb = (await call('GET', '/lb/v2/lbaas/loadbalancers?name=web-lb')).body.loadbalancers[0];
    const vip = (await call('GET', `/network/v2.0/ports/${lb.vip_port_id}`)).body.port;
    expect(vip.dns_assignment).toEqual([{ hostname: 'web', ip_address: lb.vip_address, fqdn: 'web.prod.example.org.' }]);
    const shop = (await call('PUT', `/network/v2.0/ports/${vip.id}`, { port: { dns_name: 'shop' } })).body.port;
    expect(shop.dns_assignment[0].fqdn).toBe('shop.prod.example.org.');
    const moved = await call('PUT', `/network/v2.0/ports/${vip.id}`, { port: { fixed_ips: [{ ip_address: '10.10.1.200' }] } });
    expect([moved.status, moved.body.error.message]).toEqual([409, `The addresses of port ${vip.id} are used by a load balancer and can not be changed`]);
    const off = (await call('PUT', `/network/v2.0/networks/${web.id}`, { network: { dns_domain: null } })).body.network;
    expect(off.dns_domain).toBe('');
    expect((await call('GET', `/network/v2.0/ports/${web01.id}`)).body.port.dns_assignment[0].fqdn).toBe('www.openstacklocal.');
    const calls = (await app.inject({ method: 'GET', url: '/__mock/calls' })).json();
    expect(calls.violations.filter((v: { token: string }) => v.token === s)).toEqual([]);
  });

  it('logs in through the identity API', async () => {
    const r = await app.inject({ method: 'POST', url: '/identity/v2.0/tokens', payload: { auth: { passwordCredentials: { username: 'admin@internal', password: 'x' } } } });
    expect(r.statusCode).toBe(200);
    expect(r.json().access.token.id).toMatch(/^mock-token/);
  });
});
