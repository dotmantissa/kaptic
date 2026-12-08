import Fastify from 'fastify';
import { readConfig } from './config.js';
import { createApp, serverOptions } from './http/app.js';

async function main() {
  process.umask(0o077);
  const config = readConfig();
  const app = createApp(config, { server: Fastify(serverOptions) });
  const address = await app.listen({ host: config.host, port: config.port });
  console.info(`Kaptic listening on ${address}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().catch(() => { process.exitCode = 1; }));
  }
}

main().catch(() => {
  console.error('Kaptic could not start. Check environment, database access, and the listen address.');
  process.exitCode = 1;
});
