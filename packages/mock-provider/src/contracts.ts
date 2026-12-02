// Loads contracts/*.yaml (the OpenAPI 3.1 contracts of ovirt-provider-ovn)
// and validates requests and responses against them with Ajv (JSON Schema
// 2020-12, which is what OpenAPI 3.1 schemas are). Ajv and ajv-formats are
// CommonJS: their default export may come wrapped in `default`.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020Import, { type ValidateFunction, type ErrorObject } from 'ajv/dist/2020.js';
import addFormatsImport from 'ajv-formats';
import { parse } from 'yaml';

const Ajv2020 = (Ajv2020Import as unknown as { default?: typeof Ajv2020Import }).default ?? Ajv2020Import;
const addFormats = (addFormatsImport as unknown as { default?: typeof addFormatsImport }).default ?? addFormatsImport;

export type ApiName = 'network' | 'identity' | 'lb';

export const SPEC_FILES: Record<ApiName, string> = {
  network: 'network-v2.yaml',
  identity: 'identity-v2.yaml',
  lb: 'load-balancer-v2.yaml',
};

/** Version prefix each server is called with (the provider drops the first path segment). */
export const VERSION_PREFIX: Record<ApiName, string> = {
  network: '/v2.0',
  identity: '/v2.0',
  lb: '/v2',
};

export interface Operation {
  api: ApiName;
  method: string;
  path: string;
  operationId: string;
  regex: RegExp;
  paramNames: string[];
  requestSchema?: string;
  /** status ("200", "default") -> schema ref, or null when the response has no body */
  responses: Record<string, string | null>;
  secured: boolean;
}

const here = dirname(fileURLToPath(import.meta.url));

export function contractsDir(): string {
  return process.env.CONTRACTS_DIR ?? resolve(here, '../../../contracts');
}

function escapePointer(s: string): string {
  return s.replace(/~/g, '~0').replace(/\//g, '~1');
}

const METHODS = ['get', 'post', 'put', 'delete', 'patch'];

type Json = Record<string, any>;  

export class Contracts {
  readonly docs: Record<ApiName, Json>;
  readonly operations: Operation[];
  private readonly ajv: InstanceType<typeof Ajv2020>;
  private readonly cache = new Map<string, ValidateFunction>();

  constructor(dir = contractsDir()) {
    this.docs = {} as Record<ApiName, Json>;
    this.ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false });
    addFormats(this.ajv);
    this.operations = [];
    for (const api of Object.keys(SPEC_FILES) as ApiName[]) {
      const doc = parse(readFileSync(resolve(dir, SPEC_FILES[api]), 'utf8')) as Json;
      this.docs[api] = doc;
      this.ajv.addSchema(doc, api);
      this.operations.push(...this.collect(api, doc));
    }
  }

  private collect(api: ApiName, doc: Json): Operation[] {
    const out: Operation[] = [];
    const globalSecured = Array.isArray(doc.security) && doc.security.length > 0;
    for (const [path, item] of Object.entries<Json>(doc.paths ?? {})) {
      for (const method of METHODS) {
        const op = item[method] as Json | undefined;
        if (!op) continue;
        const ptr = `#/paths/${escapePointer(path)}/${method}`;
        const paramNames: string[] = [];
        const pattern = path.replace(/\{([^}]+)\}/g, (_m, name: string) => {
          paramNames.push(name);
          return '([^/]+)';
        });
        const regex = new RegExp(`^${pattern === '/' ? '/?' : pattern.replace(/\/$/, '')}/?$`);
        let requestSchema: string | undefined;
        const rb = this.deref(doc, op.requestBody);
        if (rb?.content?.['application/json']?.schema) {
          requestSchema = `${api}${ptr}/requestBody/content/application~1json/schema`;
          if (op.requestBody.$ref) {
            requestSchema = `${api}${op.requestBody.$ref}/content/application~1json/schema`;
          }
        }
        const responses: Record<string, string | null> = {};
        for (const [status, r] of Object.entries<Json>(op.responses ?? {})) {
          const resolved = this.deref(doc, r);
          if (resolved?.content?.['application/json']?.schema) {
            responses[status] = r.$ref
              ? `${api}${r.$ref}/content/application~1json/schema`
              : `${api}${ptr}/responses/${status}/content/application~1json/schema`;
          } else {
            responses[status] = null;
          }
        }
        const secured = op.security ? op.security.length > 0 : globalSecured;
        out.push({ api, method: method.toUpperCase(), path, operationId: op.operationId, regex, paramNames, requestSchema, responses, secured });
      }
    }
    return out;
  }

  private deref(doc: Json, obj: Json | undefined): Json | undefined {
    if (!obj || !obj.$ref) return obj;
    const parts = String(obj.$ref).replace(/^#\//, '').split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
    let cur: Json | undefined = doc;
    for (const p of parts) cur = cur?.[p];
    return cur;
  }

  /** Finds the operation for a path relative to the API server (version prefix stripped). */
  match(api: ApiName, method: string, path: string): { op: Operation; params: Record<string, string> } | null {
    const p = path.replace(/\.json$/, '') || '/';
    for (const op of this.operations) {
      if (op.api !== api || op.method !== method) continue;
      const m = op.regex.exec(p);
      if (!m) continue;
      const params: Record<string, string> = {};
      op.paramNames.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1])));
      return { op, params };
    }
    return null;
  }

  /** True when some operation serves this path with another method (-> 405). */
  pathExists(api: ApiName, path: string): boolean {
    const p = path.replace(/\.json$/, '') || '/';
    return this.operations.some((op) => op.api === api && op.regex.test(p));
  }

  private validator(ref: string): ValidateFunction {
    let v = this.cache.get(ref);
    if (!v) {
      v = this.ajv.compile({ $ref: ref });
      this.cache.set(ref, v);
    }
    return v;
  }

  validateRequest(op: Operation, body: unknown): string[] {
    if (!op.requestSchema) return [];
    return this.run(this.validator(op.requestSchema), body);
  }

  validateResponse(op: Operation, status: number, body: unknown): string[] {
    const key = op.responses[String(status)] !== undefined ? String(status) : 'default';
    const ref = op.responses[key];
    if (ref === undefined) return [`status ${status} is not documented for ${op.operationId}`];
    if (ref === null) return body === undefined || body === null || body === '' ? [] : [`${op.operationId} ${status} must have no body`];
    return this.run(this.validator(ref), body);
  }

  private run(v: ValidateFunction, data: unknown): string[] {
    if (v(data)) return [];
    return (v.errors ?? []).map((e: ErrorObject) => `${e.instancePath || '/'} ${e.message}${e.params ? ' ' + JSON.stringify(e.params) : ''}`);
  }

  operationIds(): { api: ApiName; operationId: string; method: string; path: string }[] {
    return this.operations.map(({ api, operationId, method, path }) => ({ api, operationId, method, path }));
  }
}
