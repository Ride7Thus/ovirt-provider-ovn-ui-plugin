// Identity API (Keystone v2.0 subset).
import { HttpError, TENANT_ID, TENANT_NAME } from './state';
import type { Handler } from './network';

export interface IdentityDeps {
  /** Creates a session for a username and returns its token, or null for bad credentials. */
  login(username: string, password: string): string | null;
  /** True when the token belongs to an existing session. */
  valid(token: string): boolean;
  publicBase: string;
}

export function identityHandlers(deps: IdentityDeps): Record<string, Handler> {
  const access = (token: string) => ({
    access: {
      token: { id: token, expires: '2026-12-03T14:00:00Z' },
      user: { username: 'admin', roles_links: [], id: '', roles: [{ name: 'admin' }], name: 'admin' },
      serviceCatalog: [
        svc('network', 'neutron', `${deps.publicBase}/network`),
        svc('identity', 'keystone', `${deps.publicBase}/identity/v2.0`),
        svc('compute', 'nova', `${deps.publicBase}/network/v2.1/${TENANT_ID}`),
      ],
    },
  });
  return {
    listVersions: () => ({
      status: 200,
      body: { versions: [{ id: 'v2.0', status: 'CURRENT', links: [{ href: `${deps.publicBase}/identity/v2.0`, rel: 'self' }] }] },
    }),
    createToken: (_s, r) => {
      const auth = r.body?.auth ?? {};
      if (auth.token) {
        if (!deps.valid(auth.token.id)) throw new HttpError(401, 'Invalid token');
        return { status: 200, body: access(auth.token.id) };
      }
      const c = auth.passwordCredentials ?? {};
      const token = deps.login(c.username, c.password);
      if (!token) throw new HttpError(401, 'Authentication failed: invalid user name or password');
      return { status: 200, body: access(token) };
    },
    listTenants: () => ({
      status: 200,
      body: { tenants: [{ id: TENANT_ID, name: TENANT_NAME, description: 'tenant', enabled: true }] },
    }),
  };
}

function svc(type: string, name: string, url: string) {
  return { endpoints: [{ adminURL: url, internalURL: url, publicURL: url, region: 'RegionOne', id: '00000000000000000000000000000001' }], endpoints_links: [], type, name };
}
