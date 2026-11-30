import { beforeAll, describe, expect, it } from 'vitest';
import { buildMock } from '../src/server';

const app = buildMock();
let token = '';
async function req(method: string, url: string, body?: unknown) {
  const r = await app.inject({
    method: method as 'GET',
    url,
    headers: { 'x-auth-token': token, 'content-type': 'application/json' },
    payload: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.statusCode, body: r.body ? r.json() : undefined };
}

beforeAll(async () => {
  token = (await app.inject({ method: 'POST', url: '/__mock/sessions', payload: { scenario: 'default' } })).json().token;
});

describe('mock load balancer API', () => {
  it('serves the seeded load balancers within the contract', async () => {
    const lbs = (await req('GET', '/lb/v2/lbaas/loadbalancers')).body.loadbalancers;
    const byName = Object.fromEntries(lbs.map((l: any) => [l.name, l]));
    expect(byName['web-lb'].operating_status).toBe('ONLINE');
    expect(byName['db-lb'].operating_status).toBe('DEGRADED');
    for (const p of ['listeners', 'pools', 'healthmonitors']) expect((await req('GET', `/lb/v2/lbaas/${p}`)).status).toBe(200);
    const tree = (await req('GET', `/lb/v2/lbaas/loadbalancers/${byName['dns-lb'].id}/status`)).body;
    expect(tree.statuses.loadbalancer.listeners[0].pools[0].members[0].operating_status).toBe('NO_MONITOR');
    for (const path of ['providers', 'flavors', 'flavorprofiles', 'availabilityzones', 'availabilityzoneprofiles', 'l7policies', 'quotas', 'quotas/defaults']) {
      expect((await req('GET', `/lb/v2/lbaas/${path}`)).status, path).toBe(200);
    }
    const calls = (await app.inject({ method: 'GET', url: '/__mock/calls' })).json();
    expect(calls.violations).toEqual([]);
  });

  it('rejects unsupported protocols and refuses delete without cascade', async () => {
    const lbs = (await req('GET', '/lb/v2/lbaas/loadbalancers?name=web-lb')).body.loadbalancers;
    const bad = await req('POST', '/lb/v2/lbaas/listeners', { listener: { loadbalancer_id: lbs[0].id, protocol: 'HTTP', protocol_port: 8080 } });
    expect(bad.status).toBe(400);
    expect((await req('DELETE', `/lb/v2/lbaas/loadbalancers/${lbs[0].id}`)).status).toBe(400);
    expect((await req('DELETE', `/lb/v2/lbaas/loadbalancers/${lbs[0].id}?cascade=true`)).status).toBe(204);
    const ports = (await req('GET', '/network/v2.0/ports')).body.ports;
    expect(ports.some((p: any) => p.name === `octavia-lb-${lbs[0].id}`)).toBe(false);
  });

  it('keeps the model unchanged when a request fails', async () => {
    const lb = (await req('GET', '/lb/v2/lbaas/loadbalancers?name=dns-lb')).body.loadbalancers[0];
    const before = (await req('GET', `/lb/v2/lbaas/loadbalancers/${lb.id}/status`)).body;
    const r = await req('POST', '/lb/v2/lbaas/listeners', {
      listener: { loadbalancer_id: lb.id, protocol: 'TCP', protocol_port: 53, default_pool: { protocol: 'UDP', lb_algorithm: 'SOURCE_IP_PORT' } },
    });
    expect(r.status).toBe(400);
    expect((await req('GET', `/lb/v2/lbaas/loadbalancers/${lb.id}/status`)).body).toEqual(before);
  });
});
