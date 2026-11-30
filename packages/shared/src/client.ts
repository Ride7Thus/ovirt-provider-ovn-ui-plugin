// Typed clients for the three provider APIs, as served through the BFF:
//   <base>/api/network  -> Networking API  (/v2.0)
//   <base>/api/identity -> Identity API    (/v2.0)
//   <base>/api/lb       -> Load Balancer API (/v2)
import createClient, { type Middleware } from 'openapi-fetch';
import type { IdPaths, LbPaths, NetPaths } from './types';
import { ApiError } from './errors';

export interface ApiOptions {
  /** Base URL of the BFF, e.g. "./" (relative, works behind any proxy prefix). */
  baseUrl: string;
  getToken: () => string | null;
  /** Called on 401/403 so the app can refresh the SSO token. */
  onUnauthorized?: (status: number) => void;
  fetch?: typeof fetch;
}

function join(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path}`;
}

export function createApi(opts: ApiOptions) {
  const auth: Middleware = {
    onRequest({ request }) {
      const token = opts.getToken();
      if (token) request.headers.set('X-Auth-Token', token);
      return request;
    },
    async onResponse({ response, schemaPath }) {
      if (response.ok) return response;
      if (response.status === 401 || response.status === 403) opts.onUnauthorized?.(response.status);
      let body: unknown;
      const text = await response.clone().text();
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      throw ApiError.fromBody(response.status, body, schemaPath);
    },
  };
  const base = opts.baseUrl;
  const common = { fetch: opts.fetch };
  const network = createClient<NetPaths>({ baseUrl: join(base, 'api/network'), ...common });
  const identity = createClient<IdPaths>({ baseUrl: join(base, 'api/identity'), ...common });
  const lb = createClient<LbPaths>({ baseUrl: join(base, 'api/lb'), ...common });
  network.use(auth);
  lb.use(auth);
  identity.use(auth);
  return { network, identity, lb };
}

export type Api = ReturnType<typeof createApi>;

/** Unwraps an openapi-fetch result (errors are already thrown by the middleware). */
export function data<T>(res: { data?: T; error?: unknown; response: Response }): T {
  if (res.data === undefined) {
    if (res.response.status === 204 || res.response.status === 202 || res.response.status === 200) {
      return undefined as T;
    }
    throw ApiError.fromBody(res.response.status, res.error);
  }
  return res.data;
}
