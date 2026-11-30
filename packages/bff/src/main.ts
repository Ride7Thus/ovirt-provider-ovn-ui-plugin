import { loadConfig } from './config';
import { buildApp } from './app';

const cfg = loadConfig();
const app = buildApp(cfg);
await app.listen({ host: cfg.host, port: cfg.port });
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    app.close().then(() => process.exit(0));
  });
}
