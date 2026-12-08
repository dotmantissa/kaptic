import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { idParam } from './input.js';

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
