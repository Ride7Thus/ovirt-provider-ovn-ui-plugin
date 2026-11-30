// Control of the mock provider from the tests.
export const MOCK_URL = 'http://127.0.0.1:9000';

export type Scenario = 'default' | 'empty' | 'no-lb' | 'no-gateway-chassis';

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

export interface CallLog {
  calls: Record<string, number>;
  violations: { op: string; token?: string; kind: string; status?: number; errors: string[] }[];
  operations: { api: string; operationId: string; method: string; path: string }[];
}

export async function callLog(): Promise<CallLog> {
  return (await fetch(`${MOCK_URL}/__mock/calls`)).json();
}
