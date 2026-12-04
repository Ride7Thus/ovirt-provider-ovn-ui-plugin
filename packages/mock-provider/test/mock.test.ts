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

  it('logs in through the identity API', async () => {
    const r = await app.inject({ method: 'POST', url: '/identity/v2.0/tokens', payload: { auth: { passwordCredentials: { username: 'admin@internal', password: 'x' } } } });
    expect(r.statusCode).toBe(200);
    expect(r.json().access.token.id).toMatch(/^mock-token/);
  });
});
