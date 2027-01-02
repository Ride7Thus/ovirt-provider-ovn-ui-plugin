// Control of the mock provider from the tests.
export const MOCK_URL = 'http://127.0.0.1:9000';

export type Scenario = 'default' | 'empty' | 'no-lb' | 'no-gateway-chassis' | 'provider-1.5' | 'dns';

export async function newSession(scenario: Scenario = 'default'): Promise<string> {
  const r = await fetch(`${MOCK_URL}/__mock/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scenario }),
  });
  if (!r.ok) throw new Error(`mock session: ${r.status}`);
  return (await r.json()).token;
}

/** Makes the next `times` calls of an operation ("network:listNetworks") fail. */
export async function injectFault(token: string, op: string, status = 500, message = 'Injected failure', times = 1) {
  const r = await fetch(`${MOCK_URL}/__mock/sessions/${token}/faults`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, status, message, times }),
  });
  if (!r.ok) throw new Error(`mock fault: ${r.status}`);
}

/** A request to the provider API of a mock session ("/network/v2.0/ports"), to set up what a test starts from. */
export async function mockApi(token: string, method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(`${MOCK_URL}${path}`, {
    method,
    headers: { 'x-auth-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`mock ${method} ${path}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? undefined : r.json();
}

/** A port named `name` on network `network` (by name) with the given fixed IPs ('' = picked by the provider). */
export async function multiIpPort(token: string, network: string, name: string, ips: string[]): Promise<{ id: string }> {
  const nets = (await mockApi(token, 'GET', `/network/v2.0/networks?name=${network}`)).networks;
  const subnet = (await mockApi(token, 'GET', `/network/v2.0/subnets?network_id=${nets[0].id}`)).subnets[0];
  const fixed_ips = ips.map((ip) => (ip ? { ip_address: ip, subnet_id: subnet.id } : { subnet_id: subnet.id }));
  return (await mockApi(token, 'POST', '/network/v2.0/ports', { port: { network_id: nets[0].id, name, fixed_ips } })).port;
}

export interface CallLog {
  calls: Record<string, number>;
  violations: { op: string; token?: string; kind: string; status?: number; errors: string[] }[];
  operations: { api: string; operationId: string; method: string; path: string }[];
}

export async function callLog(): Promise<CallLog> {
  return (await fetch(`${MOCK_URL}/__mock/calls`)).json();
}
