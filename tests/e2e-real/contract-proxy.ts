// Contract proxy for the e2e-real suite: stands where the mock provider
// stands (port 9000, same paths and /__mock/* control API), forwards to a
// real ovirt-provider-ovn and validates every request and response against
// contracts/*.yaml. Violations are recorded per token, like the mock does,
// so the same fixtures fail a test whose traffic is outside the contracts.
//
//   /network/<ver>/...  -> $PROVIDER_NETWORK   (http://provider:9696)
//   /identity/<ver>/... -> $PROVIDER_IDENTITY  (http://provider:35357)
//   /lb/<ver>/...       -> $PROVIDER_LB        (http://provider:9876)
//   /engine/ovirt-engine/api/{vms,vms/:id/nics,clusters,hosts} -> static VMs and
//                       their vNICs (the ids the seed uses), answered like the
//                       engine without ?follow (clusters and hosts by id)
//   /__mock/...         the control API of the mock, as far as the fixtures use it
import Fastify from 'fastify';
import { request } from 'undici';
import { Contracts, type ApiName } from '@ovn-ui/mock-provider/contracts';
import { VMS } from './vms';

const PORT = Number(process.env.PROXY_PORT ?? 9000);
const UPSTREAM: Record<ApiName, string> = {
  network: process.env.PROVIDER_NETWORK ?? 'http://provider:9696',
  identity: process.env.PROVIDER_IDENTITY ?? 'http://provider:35357',
  lb: process.env.PROVIDER_LB ?? 'http://provider:9876',
};
const VERSION: Record<ApiName, string> = { network: '/v2.0', identity: '/v2.0', lb: '/v2' };

/**
 * Known contract drift of the provider (docs/provider-issues.md), reported but
 * not failing tests: "<api>:<operationId>" -> substring of the violation.
 */
const KNOWN: { op: string; match: string; issue: string }[] = [
  { op: 'identity:createToken', match: '/access/serviceCatalog/', issue: 'provider-issues #1: load-balancer/octavia not in the Service enums' },
];

interface Violation {
  op: string;
  token?: string;
  kind: 'request' | 'response';
  status?: number;
  errors: string[];
  known?: string;
}

const contracts = new Contracts();
const calls = new Map<string, number>();
const violations: Violation[] = [];
const known: Violation[] = [];
let sessions = 0;

const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024 });
app.removeAllContentTypeParsers();
app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

function record(v: Violation) {
  const k = KNOWN.find((x) => x.op === v.op && v.errors.some((e) => e.includes(x.match)));
  if (k) known.push({ ...v, known: k.issue });
  else violations.push(v);
}

for (const api of ['network', 'identity', 'lb'] as ApiName[]) {
  app.all(`/${api}/*`, async (req, reply) => {
    const rest = (req.params as { '*': string })['*'];
    const path = '/' + rest.split('/').slice(1).join('/').replace(/\?.*$/, '');
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    const token = typeof req.headers['x-auth-token'] === 'string' ? req.headers['x-auth-token'] : undefined;
    const raw = req.body as Buffer | undefined;
    let body: unknown;
    try {
      body = raw && raw.length ? JSON.parse(raw.toString()) : undefined;
    } catch {
      body = undefined;
    }
    const m = contracts.match(api, req.method, path);
    if (m) {
      const key = `${api}:${m.op.operationId}`;
      calls.set(key, (calls.get(key) ?? 0) + 1);
      if (m.op.requestSchema) {
        const errors = contracts.validateRequest(m.op, body ?? {});
        if (errors.length) record({ op: key, token, kind: 'request', errors });
      }
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (token) headers['x-auth-token'] = token;
    if (raw && raw.length) headers['content-type'] = 'application/json';
    const res = await request(`${UPSTREAM[api]}${VERSION[api]}${path}${qs}`, { method: req.method as 'GET', headers, body: raw && raw.length ? raw : undefined });
    const text = await res.body.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = text;
    }
    if (m) {
      const errors = contracts.validateResponse(m.op, res.statusCode, json);
      if (errors.length) record({ op: `${api}:${m.op.operationId}`, token, kind: 'response', status: res.statusCode, errors });
    }
    reply.code(res.statusCode);
    if (!text) return reply.send();
    reply.header('content-type', 'application/json');
    return reply.send(text);
  });
}

const ids = (names: string[]) => new Map([...new Set(names)].map((n, i) => [n, `${i + 1}`]));
const clusterIds = ids(VMS.map((v) => v.cluster));
const hostIds = ids(VMS.map((v) => v.host));
app.get('/engine/ovirt-engine/api/vms', async () => ({
  vm: VMS.map((v) => ({ id: v.id, name: v.name, status: v.status, cluster: { id: clusterIds.get(v.cluster) }, host: { id: hostIds.get(v.host) } })),
}));
app.get('/engine/ovirt-engine/api/vms/:id/nics', async (req, reply) => {
  const vm = VMS.find((v) => v.id === (req.params as { id: string }).id);
  if (!vm) return reply.code(404).send({ detail: 'Entity not found' });
  return { nic: [{ id: vm.nic, name: 'nic1' }] };
});
app.get('/engine/ovirt-engine/api/clusters', async () => ({ cluster: [...clusterIds].map(([name, id]) => ({ id, name })) }));
app.get('/engine/ovirt-engine/api/hosts', async () => ({ host: [...hostIds].map(([name, id]) => ({ id, name })) }));

app.post('/__mock/sessions', async () => ({ token: `e2e-real-${String(++sessions).padStart(4, '0')}` }));
app.post('/__mock/sessions/:token/faults', async (_req, reply) => reply.code(501).send({ error: 'faults are not supported against a real provider' }));
app.get('/__mock/calls', async () => ({ calls: Object.fromEntries([...calls].sort()), violations, known, operations: contracts.operationIds() }));
app.get('/__mock/healthz', async () => ({ ok: true }));

await app.listen({ host: '0.0.0.0', port: PORT });
console.log(`contract proxy on :${PORT} -> ${JSON.stringify(UPSTREAM)}`);
