import { resolve } from 'node:path';

export interface Config {
  host: string;
  port: number;
  networkUrl: string;
  identityUrl: string;
  /** Empty when the load balancer API is not configured. */
  lbUrl: string;
  /** Engine base URL incl. context, e.g. https://engine.example.com/ovirt-engine; empty = no VM names. */
  engineUrl: string;
  caFile?: string;
  tlsInsecure: boolean;
  staticDir?: string;
  vmCacheSeconds: number;
  timeoutMs: number;
  version: string;
  build: { commit: string; date: string };
  logLevel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const strip = (s: string | undefined) => (s ?? '').trim().replace(/\/+$/, '');
  return {
    host: env.BFF_HOST ?? '0.0.0.0',
    port: Number(env.BFF_PORT ?? 8080),
    networkUrl: strip(env.PROVIDER_NETWORK_URL ?? 'https://localhost:9696/v2.0'),
    identityUrl: strip(env.PROVIDER_IDENTITY_URL ?? 'https://localhost:35357/v2.0'),
    lbUrl: strip(env.PROVIDER_LB_URL ?? 'https://localhost:9876/v2'),
    engineUrl: strip(env.ENGINE_URL ?? ''),
    caFile: env.CA_FILE || undefined,
    tlsInsecure: env.TLS_INSECURE === '1' || env.TLS_INSECURE === 'true',
    staticDir: env.STATIC_DIR ? resolve(env.STATIC_DIR) : undefined,
    vmCacheSeconds: Number(env.VM_CACHE_SECONDS ?? 30),
    timeoutMs: Number(env.UPSTREAM_TIMEOUT_MS ?? 30000),
    version: env.APP_VERSION ?? '0.0.0-dev',
    build: { commit: env.APP_COMMIT || 'dev', date: env.APP_BUILD_DATE || '' },
    logLevel: env.LOG_LEVEL ?? 'info',
  };
}
