import { buildMock } from './server';

const port = Number(process.env.MOCK_PORT ?? 9000);
const host = process.env.MOCK_HOST ?? '0.0.0.0';
const app = buildMock({
  staticToken: process.env.MOCK_STATIC_TOKEN ?? 'dev',
  publicBase: process.env.MOCK_PUBLIC_BASE ?? `http://localhost:${port}`,
  logger: process.env.MOCK_LOG === '1',
});
await app.listen({ port, host });
console.log(`mock ovirt-provider-ovn listening on http://${host}:${port}`);
