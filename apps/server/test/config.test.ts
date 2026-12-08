import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config.js';
import { createApp } from '../src/http/app.js';

test('the public origin and download URL must not carry credentials or redirects', () => {
  assert.equal(readConfig({}).publicOrigin, 'http://localhost:3000');
  assert.throws(() => readConfig({ PUBLIC_ORIGIN: 'http://example.com' }), /HTTPS/);
  assert.throws(() => readConfig({ PUBLIC_ORIGIN: 'https://example.com/app' }), /path/);
  assert.throws(() => readConfig({ APK_DOWNLOAD_URL: 'https://example.com/kaptic.apk?token=secret' }), /direct public/);
});

test('liveness does not depend on a market data key or RPC', async (context) => {
  const app = createApp(readConfig({ DATABASE_PATH: ':memory:' }));
  context.after(() => app.close());
  const response = await app.inject('/healthz');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok' });
  assert.equal(response.headers['cache-control'], 'no-store');
});
