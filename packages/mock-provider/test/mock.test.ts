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
