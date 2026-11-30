// BFF: serves the SPA and proxies the provider APIs and the engine VMs API.
// The browser only talks to this server (same origin as the engine through
// Apache), so the provider needs no CORS. The SSO token passes through as
// X-Auth-Token; the BFF neither validates nor stores it.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { Agent, request } from 'undici';
import type { Config } from './config';

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'content-length', 'content-encoding']);

interface VmView {
  id: string;
  name: string;
  status: string;
  cluster?: string;
  host?: string;
}

export function buildApp(cfg: Config): FastifyInstance {
  const app = Fastify({ logger: { level: cfg.logLevel }, bodyLimit: 4 * 1024 * 1024 });
  const ca = cfg.caFile && existsSync(cfg.caFile) ? readFileSync(cfg.caFile) : undefined;
  const dispatcher = new Agent({
    connect: { ca, rejectUnauthorized: !cfg.tlsInsecure },
    headersTimeout: cfg.timeoutMs,
    bodyTimeout: cfg.timeoutMs,
  });

  // raw bodies: forwarded as they are
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  const errorBody = (status: number, message: string, title: string) => ({ error: { message, code: status, title } });

  async function proxy(base: string, req: FastifyRequest, reply: FastifyReply) {
    if (!base) return reply.code(503).send(errorBody(503, 'This API is not configured', 'Service Unavailable'));
    const rest = (req.params as { '*': string })['*'] ?? '';
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    const url = `${base}/${rest}${qs}`;
    const headers: Record<string, string> = { accept: 'application/json' };
    const token = req.headers['x-auth-token'];
    if (typeof token === 'string') headers['x-auth-token'] = token;
    const body = req.body as Buffer | undefined;
    if (body && body.length) headers['content-type'] = String(req.headers['content-type'] ?? 'application/json');
    try {
      const res = await request(url, {
        method: req.method as 'GET',
        headers,
        body: body && body.length ? body : undefined,
        dispatcher,
      });
      reply.code(res.statusCode);
      for (const [k, v] of Object.entries(res.headers)) {
        if (!HOP_BY_HOP.has(k.toLowerCase()) && v !== undefined) reply.header(k, v);
      }
      const buf = Buffer.from(await res.body.arrayBuffer());
      return reply.send(buf.length ? buf : undefined);
    } catch (e) {
      req.log.warn({ err: e, url }, 'upstream request failed');
      const msg = e instanceof Error ? e.message : String(e);
      return reply.code(502).send(errorBody(502, `The provider is not reachable: ${msg}`, 'Bad Gateway'));
    }
  }

  for (const [prefix, base] of [
    ['network', cfg.networkUrl],
    ['identity', cfg.identityUrl],
    ['lb', cfg.lbUrl],
  ] as const) {
    app.all(`/api/${prefix}/*`, (req, reply) => proxy(base, req, reply));
    app.all(`/api/${prefix}`, (req, reply) => proxy(base, req, reply));
  }

  // ---- engine VMs (names, status, cluster, host) for ports' device_id
  const vmCache = new Map<string, { at: number; vms: VmView[] }>();
  app.get('/api/engine/vms', async (req, reply) => {
    if (!cfg.engineUrl) return reply.code(503).send(errorBody(503, 'The engine API is not configured', 'Service Unavailable'));
    const token = req.headers['x-auth-token'];
    if (typeof token !== 'string' || !token) return reply.code(403).send(errorBody(403, 'Missing token', 'Forbidden'));
    const key = createHash('sha256').update(token).digest('hex');
    const hit = vmCache.get(key);
    if (hit && Date.now() - hit.at < cfg.vmCacheSeconds * 1000) return { vms: hit.vms };
    try {
      const res = await request(`${cfg.engineUrl}/api/vms?follow=cluster,host`, {
        headers: { accept: 'application/json', authorization: `Bearer ${token}`, version: '4' },
        dispatcher,
      });
      const text = await res.body.text();
      if (res.statusCode >= 400) {
        return reply.code(res.statusCode === 401 ? 403 : 502).send(errorBody(502, `The engine answered ${res.statusCode}`, 'Bad Gateway'));
      }
       
      const json = JSON.parse(text || '{}') as { vm?: any[] };
      const vms: VmView[] = (json.vm ?? []).map((v) => ({
        id: v.id,
        name: v.name,
        status: v.status,
        cluster: v.cluster?.name,
        host: v.host?.name,
      }));
      vmCache.set(key, { at: Date.now(), vms });
      if (vmCache.size > 100) vmCache.delete(vmCache.keys().next().value as string);
      return { vms };
    } catch (e) {
      req.log.warn({ err: e }, 'engine request failed');
      return reply.code(502).send(errorBody(502, 'The engine is not reachable', 'Bad Gateway'));
    }
  });

  // ---- capabilities: which APIs are usable (LB may be disabled with octavia-port=0)
  // (cached per token: the probe itself needs no token, but the mock serves
  // several providers keyed by token)
  const capsCache = new Map<string, { at: number; lb: boolean }>();
  app.get('/api/capabilities', async (req) => {
    const token = typeof req.headers['x-auth-token'] === 'string' ? req.headers['x-auth-token'] : '';
    const ckey = createHash('sha256').update(token).digest('hex');
    let caps = capsCache.get(ckey);
    if (!caps || Date.now() - caps.at > 30_000) {
      let lb = false;
      if (cfg.lbUrl) {
        try {
          const res = await request(`${cfg.lbUrl}/`, {
            dispatcher,
            headersTimeout: 5000,
            bodyTimeout: 5000,
            headers: token ? { 'x-auth-token': token } : {},
          });
          await res.body.dump();
          lb = res.statusCode === 200;
        } catch {
          lb = false;
        }
      }
      caps = { at: Date.now(), lb };
      capsCache.set(ckey, caps);
      if (capsCache.size > 100) capsCache.delete(capsCache.keys().next().value as string);
    }
    return { version: cfg.version, lb: caps.lb, engine: !!cfg.engineUrl };
  });

  app.get('/healthz', async () => ({ ok: true, version: cfg.version }));

  if (cfg.staticDir && existsSync(cfg.staticDir)) {
    app.register(fastifyStatic, { root: cfg.staticDir, index: ['index.html'], cacheControl: true, maxAge: '1h' });
    app.addHook('onSend', async (req, reply, payload) => {
      if (req.url === '/' || req.url.startsWith('/?') || req.url.startsWith('/index.html')) reply.header('cache-control', 'no-cache');
      return payload;
    });
  }
  return app;
}
