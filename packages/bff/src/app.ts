// BFF: serves the SPA and proxies the provider APIs and the engine VMs API.
// The browser only talks to this server (same origin as the engine through
// Apache), so the provider needs no CORS. The SSO token passes through as
// X-Auth-Token; the BFF neither validates nor stores it. Request bodies are
// forwarded as they are.
//
// /api/engine/vms: names, status, cluster, host and vNIC ids of the VMs. The
// engine creates provider ports with device_id = vNIC id, so the vNICs of
// every VM are read as well (/vms/{id}/nics, a few at a time). Not with
// ?follow: the engine answers 500 for the whole list when following one link
// fails. Clusters, hosts and vNICs are joined by id and optional: a failure
// leaves them out, the VM names stay.
//
// /api/capabilities: which APIs are usable (the load balancer API is off with
// octavia-port = 0). Cached per token: the probe needs no token, but the mock
// serves several providers keyed by token.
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
  nics: string[];
}

const NIC_CONCURRENCY = 8;

/** Runs fn over items with at most `limit` calls at a time. */
async function mapLimit<A, B>(items: A[], limit: number, fn: (a: A) => Promise<B>): Promise<B[]> {
  const out: B[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function buildApp(cfg: Config): FastifyInstance {
  const app = Fastify({ logger: { level: cfg.logLevel }, bodyLimit: 4 * 1024 * 1024 });
  const ca = cfg.caFile && existsSync(cfg.caFile) ? readFileSync(cfg.caFile) : undefined;
  const dispatcher = new Agent({
    connect: { ca, rejectUnauthorized: !cfg.tlsInsecure },
    headersTimeout: cfg.timeoutMs,
    bodyTimeout: cfg.timeoutMs,
  });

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

  const vmCache = new Map<string, { at: number; vms: VmView[] }>();
  app.get('/api/engine/vms', async (req, reply) => {
    if (!cfg.engineUrl) return reply.code(503).send(errorBody(503, 'The engine API is not configured', 'Service Unavailable'));
    const token = req.headers['x-auth-token'];
    if (typeof token !== 'string' || !token) return reply.code(403).send(errorBody(403, 'Missing token', 'Forbidden'));
    const key = createHash('sha256').update(token).digest('hex');
    const hit = vmCache.get(key);
    if (hit && Date.now() - hit.at < cfg.vmCacheSeconds * 1000) return { vms: hit.vms };
    const get = async (name: string) => {
      const res = await request(`${cfg.engineUrl}/api/${name}`, {
        headers: { accept: 'application/json', authorization: `Bearer ${token}`, version: '4' },
        dispatcher,
      });
      const text = await res.body.text();
      if (res.statusCode >= 400) throw new EngineError(res.statusCode, `${cfg.engineUrl}/api/${name}`, text);
      return JSON.parse(text || '{}') as Record<string, any[] | undefined>;
    };
    const namesOf = async (name: string, key: string) => {
      try {
        return new Map(((await get(name))[key] ?? []).map((x) => [x.id as string, x.name as string]));
      } catch (e) {
        req.log.warn({ err: e }, `engine ${name} not available`);
        return new Map<string, string>();
      }
    };
    try {
      const [json, clusters, hosts] = await Promise.all([get('vms'), namesOf('clusters', 'cluster'), namesOf('hosts', 'host')]);
      const list = json.vm ?? [];
      let nicErrors = 0;
      const nics = await mapLimit(list, NIC_CONCURRENCY, async (v) => {
        try {
          return ((await get(`vms/${encodeURIComponent(v.id)}/nics`)).nic ?? []).map((n) => n.id as string);
        } catch {
          nicErrors++;
          return [];
        }
      });
      if (nicErrors) req.log.warn({ failed: nicErrors, vms: list.length }, 'engine vNICs not available for some VMs');
      const vms: VmView[] = list.map((v, i) => ({
        id: v.id,
        name: v.name,
        status: v.status,
        cluster: v.cluster?.name ?? clusters.get(v.cluster?.id),
        host: v.host?.name ?? hosts.get(v.host?.id),
        nics: nics[i],
      }));
      vmCache.set(key, { at: Date.now(), vms });
      if (vmCache.size > 100) vmCache.delete(vmCache.keys().next().value as string);
      return { vms };
    } catch (e) {
      if (e instanceof EngineError) {
        req.log.warn({ status: e.status, url: e.url, body: e.body.slice(0, 500) }, 'engine answered an error');
        const code = e.status === 401 ? 403 : 502;
        return reply.code(code).send(errorBody(code, `The engine answered ${e.status} for ${e.url}`, code === 403 ? 'Forbidden' : 'Bad Gateway'));
      }
      req.log.warn({ err: e }, 'engine request failed');
      return reply.code(502).send(errorBody(502, `The engine is not reachable at ${cfg.engineUrl}: ${describeError(e)}`, 'Bad Gateway'));
    }
  });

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
    return { version: cfg.version, build: cfg.build, lb: caps.lb, engine: !!cfg.engineUrl };
  });

  app.get('/healthz', async () => ({ ok: true, version: cfg.version, build: cfg.build }));

  if (cfg.staticDir && existsSync(cfg.staticDir)) {
    app.register(fastifyStatic, { root: cfg.staticDir, index: ['index.html'], cacheControl: true, maxAge: '1h' });
    app.addHook('onSend', async (req, reply, payload) => {
      if (req.url === '/' || req.url.startsWith('/?') || req.url.startsWith('/index.html')) reply.header('cache-control', 'no-cache');
      return payload;
    });
  }
  return app;
}

/** "fetch failed" says nothing: undici keeps the reason (TLS, DNS, refused) in `cause`. */
export function describeError(e: unknown): string {
  const parts: string[] = [];
  for (let cur: unknown = e; cur && parts.length < 3; cur = (cur as { cause?: unknown }).cause) {
    const { code, message } = cur as { code?: string; message?: string };
    const text = [code, message].filter(Boolean).join(' ');
    if (text && !parts.includes(text)) parts.push(text);
  }
  return parts.join(': ') || String(e);
}

class EngineError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body: string,
  ) {
    super(`engine answered ${status} for ${url}`);
  }
}
