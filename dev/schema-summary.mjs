// Prints a compact summary of component schemas of a contract:
//   node dev/schema-summary.mjs contracts/load-balancer-v2.yaml [Schema ...]
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const [file, ...names] = process.argv.slice(2);
const doc = parse(readFileSync(file, 'utf8'));
const S = doc.components.schemas;
const t = (p) => {
  if (!p) return '?';
  if (p.$ref) return p.$ref.split('/').pop();
  let s = Array.isArray(p.type) ? p.type.join('|') : p.type ?? '';
  if (p.const !== undefined) s += ` const=${JSON.stringify(p.const)}`;
  if (p.enum) s += ` enum=${JSON.stringify(p.enum)}`;
  for (const k of ['minimum', 'maximum', 'default', 'maxItems', 'maxLength']) if (p[k] !== undefined) s += ` ${k}=${JSON.stringify(p[k])}`;
  if (p.items) s += `[${t(p.items)}]`;
  if (p.allOf) s += ` allOf(${p.allOf.map(t).join(',')})`;
  if (p.oneOf) s += ` oneOf(${p.oneOf.map(t).join(',')})`;
  if (p.anyOf) s += ` anyOf(${p.anyOf.map(t).join(',')})`;
  return s;
};
for (const n of names.length ? names : Object.keys(S)) {
  const s = S[n];
  if (!s) continue;
  console.log(`## ${n} required=${JSON.stringify(s.required ?? [])}${s.allOf ? ' allOf(' + s.allOf.map(t).join(',') + ')' : ''}${s.additionalProperties === false ? ' closed' : ''}`);
  for (const [k, v] of Object.entries(s.properties ?? {})) console.log(`  ${k}: ${t(v)}`);
}
