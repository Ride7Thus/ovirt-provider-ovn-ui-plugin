// Saves the mock call log so `npm run coverage:check` can report which
// contract operations the e2e suite exercised.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callLog } from './helpers/mock';

export default async function globalTeardown() {
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(here, '.calls/calls.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(await callLog(), null, 2));
}
