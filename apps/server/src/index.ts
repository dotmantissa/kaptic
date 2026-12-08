import { readConfig } from './config.js';
import { createApp } from './http/app.js';

async function main() {
  const config = readConfig();
  const app = createApp();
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
