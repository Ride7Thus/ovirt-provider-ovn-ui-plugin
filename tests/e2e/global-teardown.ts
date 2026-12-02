// Saves the mock call log so `npm run coverage:check` can report which
// contract operations the e2e suite exercised. Only the main (Chromium) run
// writes it: the @browsers runs in other browsers cover a few tests and
// would replace the log of the whole suite.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callLog } from './helpers/mock';

export default async function globalTeardown() {
  if ((process.env.PW_BROWSER ?? 'chromium') !== 'chromium') return;
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(here, '.calls/calls.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(await callLog(), null, 2));
}
