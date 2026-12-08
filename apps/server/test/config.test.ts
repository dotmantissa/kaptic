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

test('Vercel requires durable PostgreSQL and derives an HTTPS share origin', () => {
  const env = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'kaptic.example', VERCEL_URL: 'build.example' };
  assert.throws(() => readConfig(env), /PostgreSQL DATABASE_URL/);
  assert.throws(() => readConfig({ DATABASE_URL: 'file:///data/state.sqlite' }), /PostgreSQL connection URL/);
  const DATABASE_URL = 'postgresql://app@pool.example/app?sslmode=require';
  const config = readConfig({ ...env, DATABASE_URL });
  assert.equal(config.publicOrigin, 'https://kaptic.example');
  assert.equal(new URL(config.databaseUrl!).searchParams.get('sslmode'), 'verify-full');
  assert.equal(readConfig({ ...env, DATABASE_URL, VERCEL_ENV: 'preview' }).publicOrigin, 'https://build.example');
  assert.equal(readConfig({ ...env, DATABASE_URL, PUBLIC_ORIGIN: 'https://custom.example' }).publicOrigin, 'https://custom.example');
  assert.throws(() => readConfig({ ...env, DATABASE_URL, PUBLIC_ORIGIN: 'http://localhost:3000' }), /HTTPS public origin/);
});

test('liveness does not depend on a market data key or RPC', async (context) => {
  const app = createApp(readConfig({ DATABASE_PATH: ':memory:' }));
  context.after(() => app.close());
  const response = await app.inject('/healthz');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok' });
  assert.equal(response.headers['cache-control'], 'no-store');
});
