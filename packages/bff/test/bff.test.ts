import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildMock } from '../../mock-provider/src/server';
import { buildApp, describeError } from '../src/app';
import { loadConfig } from '../src/config';

let mock: FastifyInstance;
let bff: FastifyInstance;

beforeAll(async () => {
  mock = buildMock({ staticToken: 'tok' });
  const addr = await mock.listen({ port: 0, host: '127.0.0.1' });
  bff = buildApp(
    loadConfig({
      PROVIDER_NETWORK_URL: `${addr}/network/v2.0`,
      PROVIDER_IDENTITY_URL: `${addr}/identity/v2.0`,
      PROVIDER_LB_URL: `${addr}/lb/v2`,
      ENGINE_URL: `${addr}/engine/ovirt-engine`,
      LOG_LEVEL: 'silent',
    }),
  );
});
afterAll(async () => {
  await bff.close();
  await mock.close();
});

describe('bff', () => {
  it('proxies the networking API with the token', async () => {
    const r = await bff.inject({ method: 'GET', url: '/api/network/networks?name=web-tier', headers: { 'x-auth-token': 'tok' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().networks).toHaveLength(1);
  });
  it('passes provider errors through', async () => {
    const r = await bff.inject({ method: 'GET', url: '/api/network/networks' });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.message).toBeTruthy();
  });
  it('proxies bodies', async () => {
    const r = await bff.inject({
      method: 'POST',
      url: '/api/network/networks',
      headers: { 'x-auth-token': 'tok', 'content-type': 'application/json' },
      payload: JSON.stringify({ network: { name: 'new-net' } }),
    });
    expect(r.statusCode).toBe(201);
    expect(r.json().network.name).toBe('new-net');
  });
  it('maps engine VMs', async () => {
    const r = await bff.inject({ method: 'GET', url: '/api/engine/vms', headers: { 'x-auth-token': 'tok' } });
    expect(r.statusCode).toBe(200);
    const vms = r.json().vms as { name: string; nics: string[] }[];
    expect(vms.find((v) => v.name === 'web-01')).toMatchObject({ status: 'up', cluster: 'Production', nics: [expect.any(String)] });
    expect(vms.find((v) => v.name === 'app-01')?.nics).toHaveLength(2);
  });
  it('maps ports of the engine (device_id = vNIC id) to their VM', async () => {
    const ports = (await bff.inject({ method: 'GET', url: '/api/network/ports', headers: { 'x-auth-token': 'tok' } })).json().ports as { device_id?: string; device_owner?: string }[];
    const vms = (await bff.inject({ method: 'GET', url: '/api/engine/vms', headers: { 'x-auth-token': 'tok' } })).json().vms as { id: string; nics: string[] }[];
    const engine = ports.filter((p) => p.device_owner === 'oVirt');
    expect(engine.length).toBeGreaterThan(0);
    for (const p of engine) expect(vms.some((v) => v.nics.includes(p.device_id!))).toBe(true);
  });
  it('reports capabilities', async () => {
    const r = await bff.inject({ method: 'GET', url: '/api/capabilities' });
    expect(r.json()).toMatchObject({ lb: true, engine: true, build: { commit: 'dev', date: '' } });
  });
  it('answers 502 when the provider is down', async () => {
    const down = buildApp(loadConfig({ PROVIDER_NETWORK_URL: 'http://127.0.0.1:1/v2.0', LOG_LEVEL: 'silent' }));
    const r = await down.inject({ method: 'GET', url: '/api/network/networks', headers: { 'x-auth-token': 'tok' } });
    expect(r.statusCode).toBe(502);
    expect(r.json().error.code).toBe(502);
  });
  it('names the cause of an unreachable engine', async () => {
    const down = buildApp(loadConfig({ ENGINE_URL: 'http://127.0.0.1:1/ovirt-engine', LOG_LEVEL: 'silent' }));
    const r = await down.inject({ method: 'GET', url: '/api/engine/vms', headers: { 'x-auth-token': 'tok' } });
    await down.close();
    expect(r.statusCode).toBe(502);
    expect(r.json().error.message).toMatch(/http:\/\/127\.0\.0\.1:1\/ovirt-engine: .*ECONNREFUSED/);
  });
  it('describes nested causes', () => {
    const e = new TypeError('fetch failed', { cause: Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) });
    expect(describeError(e)).toBe('fetch failed: UNABLE_TO_VERIFY_LEAF_SIGNATURE unable to verify the first certificate');
  });
});
