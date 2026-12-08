import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config.js';
import { createApp } from '../src/http/app.js';

test('the landing has a static example and honest unpublished state independent of payer review', async (context) => {
  const app = createApp(readConfig({ DATABASE_PATH: ':memory:' }));
  context.after(() => app.close());
  const landing = await app.inject('/');
  assert.equal(landing.statusCode, 200);
  assert.match(landing.headers['content-type'] ?? '', /^text\/html/);
  assert.match(landing.body, /Illustrative offer/);
  assert.match(landing.body, /314 USDC \+ 30,000 tokens/);
  assert.match(landing.body, /Android APK not published yet/);
  assert.match(landing.body, /class="split-art"/);
  assert.match(landing.body, /href="\/assets\/landing\/tideglass\.css"/);
  assert.doesNotMatch(landing.body, /<script|class="download"|Sanshiro Kubota|CC BY 2\.0/);

  const payer = await app.inject('/p/1234567890abcdefghijklmn');
  assert.equal(payer.statusCode, 200);
  assert.match(payer.body, /Review a payout/);
  assert.doesNotMatch(payer.body, /Download Android APK/);
});

test('the configured APK is a direct anchor and landing assets are local and allowlisted', async (context) => {
  const apk = 'https://example.com/releases/kaptic-v0.1.0.apk';
  const app = createApp(readConfig({ DATABASE_PATH: ':memory:', APK_DOWNLOAD_URL: apk }));
  context.after(() => app.close());
  const landing = await app.inject('/');
  assert.equal(landing.statusCode, 200);
  assert.ok(landing.body.includes(`<a class="download" href="${apk}">Download Android APK`));
  assert.doesNotMatch(landing.body, /not published yet|<script/);

  for (const [asset, type] of [
    ['instrument-sans.woff2', 'font/woff2'],
    ['instrument-serif-italic.woff2', 'font/woff2'],
  ]) {
    const response = await app.inject(`/assets/landing/${asset}`);
    assert.equal(response.statusCode, 200);
    assert.ok(response.headers['content-type']?.startsWith(type));
    assert.ok(response.rawPayload.length > 0);
  }
  const style = await app.inject('/assets/landing/tideglass.css');
  assert.equal(style.statusCode, 200);
  assert.match(style.headers['content-type'] ?? '', /^text\/css/);
  assert.equal(style.headers['cache-control'], 'no-store');
  assert.match(style.body, /prefers-reduced-motion/);
  assert.equal((await app.inject('/assets/landing/styles.css')).statusCode, 404);
  assert.equal((await app.inject('/assets/landing/neist-point-960.webp')).statusCode, 404);
  assert.equal((await app.inject('/assets/landing/index.html')).statusCode, 404);
});
