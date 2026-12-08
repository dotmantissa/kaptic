import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { idParam } from './input.js';

const landingAssets = {
  'styles.css': ['text/css; charset=utf-8', new URL('../../landing/styles.css', import.meta.url)],
  'instrument-sans.woff2': ['font/woff2', new URL('../../landing/instrument-sans.woff2', import.meta.url)],
  'instrument-serif-italic.woff2': ['font/woff2', new URL('../../landing/instrument-serif-italic.woff2', import.meta.url)],
  'neist-point-960.webp': ['image/webp', new URL('../../landing/neist-point-960.webp', import.meta.url)],
  'neist-point-1920.webp': ['image/webp', new URL('../../landing/neist-point-1920.webp', import.meta.url)],
} as const;

export function registerLanding(app: FastifyInstance, apkDownloadUrl?: string) {
  app.get('/', async (_request, reply) => {
    const html = await readFile(new URL('../../landing/index.html', import.meta.url), 'utf8');
    const url = apkDownloadUrl?.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
    const page = url ? html.replace('<p class="download-unavailable">Android APK not published yet</p>', () => (
      `<a class="download" href="${url}">Download Android APK <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true" focusable="false"><path d="M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`
    )) : html;
    return reply.header('content-security-policy', "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
      .type('text/html; charset=utf-8').send(page);
  });
  for (const [asset, [type, file]] of Object.entries(landingAssets)) {
    app.get(`/assets/landing/${asset}`, async (_request, reply) => reply
      .header('cache-control', 'public, max-age=3600').type(type).send(await readFile(file)));
  }
}

export function registerPayer(app: FastifyInstance) {
  app.get('/p/:id', async (request, reply) => {
    idParam(request.params);
    reply.header('content-security-policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self' ws://localhost:* wss://localhost:* ws://127.0.0.1:*");
    return reply.type('text/html; charset=utf-8').send(await readFile(new URL('../../payer/index.html', import.meta.url), 'utf8'));
  });
  app.get('/assets/payer/styles.css', async (_request, reply) => reply.type('text/css; charset=utf-8')
    .send(await readFile(new URL('../../payer/styles.css', import.meta.url))));
  app.get('/assets/payer/payer.js', async (_request, reply) => reply.type('text/javascript; charset=utf-8')
    .send(await readFile(new URL('../../dist/payer/payer.js', import.meta.url))));
}
