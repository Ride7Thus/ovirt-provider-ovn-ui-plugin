// Mock ovirt-provider-ovn on one port:
//   /network/<ver>/...   Networking API      (real provider: :9696/v2.0)
//   /identity/<ver>/...  Identity API        (real provider: :35357/v2.0)
//   /lb/<ver>/...        Load Balancer API   (real provider: :9876/v2)
//   /engine/ovirt-engine/api/{vms,vms/:id/nics,clusters,hosts}   fake engine REST API
//   /__mock/...          test control: sessions, faults, call log
// Every request and response is validated against contracts/*.yaml; any
// violation is recorded and served by GET /__mock/calls.
//
// Like the provider, the first path segment (the version) is dropped without
// checking it, and with the load balancer API disabled (octavia-port = 0) it
// does not answer (503 here). The fake engine rejects ?follow: the real one
// answers 500 when following a link fails, so the BFF must not use it.
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { Contracts, type ApiName } from './contracts';
import { identityHandlers } from './identity';
import { lbHandlers } from './lb';
import { networkHandlers, type Handler } from './network';
import { engineClusters, engineHosts, engineVmNics, engineVms } from './engine';
import { seed, SCENARIOS } from './seed';
import { HttpError, Session, TITLES } from './state';

export interface MockOptions {
  /** Token of a pre-created "default" session for dev (e.g. "dev"). */
  staticToken?: string;
  /** Base URL used in service catalogs and version links. */
  publicBase?: string;
  logger?: boolean;
}

export interface Violation {
  op: string;
  token?: string;
  kind: 'request' | 'response';
  status?: number;
  errors: string[];
}

export function buildMock(opts: MockOptions = {}): FastifyInstance {
  const contracts = new Contracts();
  const sessions = new Map<string, Session>();
  const calls = new Map<string, number>();
  const violations: Violation[] = [];
  let tokenCounter = 0;

  const newSession = (scenario: string, token?: string) => {
    const t = token ?? `mock-token-${String(++tokenCounter).padStart(4, '0')}-${Math.random().toString(36).slice(2, 10)}`;
    const s = new Session(t, scenario);
    seed(s, scenario);
    sessions.set(t, s);
    return s;
  };
  if (opts.staticToken) newSession('default', opts.staticToken);

  const handlers: Record<ApiName, Record<string, Handler>> = {
    network: networkHandlers,
    lb: lbHandlers,
    identity: identityHandlers({
      login: (u, p) => (u && p && p !== 'wrong' ? newSession('default').token : null),
      valid: (t) => sessions.has(t),
      publicBase: opts.publicBase ?? 'http://localhost:9000',
    }),
  };

  const app = Fastify({ logger: opts.logger ?? false });
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = String(body);
    if (!text) return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      const err = new HttpError(400, 'Request body is not valid JSON');
      done(err as Error, undefined);
    }
  });

  /** Error body; the load balancer API adds Octavia's fault fields (provider 1.3.1) with the same text. */
  const errorBody = (api: ApiName | undefined, status: number, message: string) => {
    const error = { message, code: status, title: TITLES[status] ?? 'Error' };
    if (api !== 'lb') return { error };
    return { faultcode: status >= 500 ? 'Server' : 'Client', faultstring: message, debuginfo: null, error };
  };
  const sendError = (reply: FastifyReply, status: number, message: string, api?: ApiName) => reply.code(status).send(errorBody(api, status, message));

  const apiRoute = (api: ApiName) => async (req: FastifyRequest, reply: FastifyReply) => {
    const rest = (req.params as { '*': string })['*'] ?? '';
    const path = '/' + rest.split('/').slice(1).join('/');
    const query = Object.fromEntries(Object.entries((req.query as Record<string, string | string[]>) ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
    const m = contracts.match(api, req.method, path);
    if (!m) {
      if (contracts.pathExists(api, path)) return sendError(reply, 405, `Method ${req.method} is not allowed on ${path}`, api);
      return sendError(reply, 404, `Incorrect path: ${path}`, api);
    }
    const { op, params } = m;
    const key = `${api}:${op.operationId}`;
    calls.set(key, (calls.get(key) ?? 0) + 1);

    let session: Session | undefined;
    const token = req.headers['x-auth-token'];
    if (op.secured) {
      session = typeof token === 'string' ? sessions.get(token) : undefined;
      if (!session) return sendError(reply, 403, 'Invalid or missing token', api);
    } else if (typeof token === 'string') {
      session = sessions.get(token);
    }
    if (api === 'lb' && session && !session.lbEnabled) return reply.code(503).send('load balancer API disabled');

    const reqErrors = contracts.validateRequest(op, req.body ?? {});
    if (op.requestSchema && reqErrors.length) {
      violations.push({ op: key, token: typeof token === 'string' ? token : undefined, kind: 'request', errors: reqErrors });
      return sendError(reply, 400, `Contract violation in request of ${op.operationId}: ${reqErrors.join('; ')}`, api);
    }

    let status: number;
    let body: unknown;
    const fault = session?.takeFault(key);
    if (fault) {
      status = fault.status;
      body = errorBody(api, fault.status, fault.message);
    } else {
      try {
        const h = handlers[api][op.operationId];
        if (!h) throw new HttpError(501, `${op.operationId} is not implemented by the mock yet`);
        const res = h(session ?? new Session('anonymous', 'empty'), { params, query, body: req.body ?? {} });
        status = res.status;
        body = res.body;
      } catch (e) {
        status = e instanceof HttpError ? e.status : 500;
        const message = e instanceof Error ? e.message : String(e);
        body = errorBody(api, status, message);
        if (!(e instanceof HttpError)) app.log.error(e);
      }
    }
    const resErrors = status === 501 ? [] : contracts.validateResponse(op, status, body);
    if (resErrors.length) violations.push({ op: key, token: typeof token === 'string' ? token : undefined, kind: 'response', status, errors: resErrors });
    reply.code(status);
    if (body === undefined) return reply.send();
    return reply.send(body);
  };

  for (const api of ['network', 'identity', 'lb'] as ApiName[]) {
    app.all(`/${api}`, async (_req, reply) => sendError(reply, 404, 'Incorrect path'));
    app.all(`/${api}/*`, apiRoute(api));
  }

  const engineList = (path: string, op: string, body: (s: Session, params: Record<string, string>) => unknown) =>
    app.get(`/engine/ovirt-engine/api/${path}`, async (req, reply) => {
      const auth = String(req.headers.authorization ?? '');
      const s = sessions.get(auth.replace(/^Bearer\s+/i, ''));
      if (!s) return reply.code(401).send({ detail: 'Unauthorized' });
      if ((req.query as { follow?: string }).follow) return reply.code(400).send({ detail: 'follow is not expected' });
      calls.set(`engine:${op}`, (calls.get(`engine:${op}`) ?? 0) + 1);
      const res = body(s, req.params as Record<string, string>);
      return res ?? reply.code(404).send({ detail: 'Entity not found' });
    });
  engineList('vms', 'listVms', engineVms);
  engineList('vms/:id/nics', 'listVmNics', (s, p) => engineVmNics(s, p.id));
  engineList('clusters', 'listClusters', engineClusters);
  engineList('hosts', 'listHosts', engineHosts);

  app.post('/__mock/sessions', async (req) => {
    const scenario = ((req.body as { scenario?: string }) ?? {}).scenario ?? 'default';
    if (!(SCENARIOS as readonly string[]).includes(scenario)) throw new Error(`unknown scenario ${scenario}`);
    return { token: newSession(scenario).token };
  });
  app.post('/__mock/sessions/:token/faults', async (req, reply) => {
    const s = sessions.get((req.params as { token: string }).token);
    if (!s) return reply.code(404).send({ error: 'no session' });
    const b = req.body as { op: string; status?: number; message?: string; times?: number };
    s.faults.push({ op: b.op, status: b.status ?? 500, message: b.message ?? 'Injected failure', times: b.times ?? 1 });
    return { ok: true };
  });
  app.get('/__mock/sessions/:token/state', async (req, reply) => {
    const s = sessions.get((req.params as { token: string }).token);
    if (!s) return reply.code(404).send({ error: 'no session' });
    const dump = (m: Map<string, unknown>) => [...m.values()];
    return { networks: dump(s.networks), subnets: dump(s.subnets), ports: dump(s.ports), routers: dump(s.routers), floatingips: dump(s.floatingips), vms: dump(s.vms) };
  });
  app.get('/__mock/calls', async () => ({
    calls: Object.fromEntries([...calls.entries()].sort()),
    violations,
    operations: contracts.operationIds(),
  }));
  app.delete('/__mock/calls', async () => {
    calls.clear();
    violations.length = 0;
    return { ok: true };
  });
  app.get('/__mock/healthz', async () => ({ ok: true }));

  return app;
}
