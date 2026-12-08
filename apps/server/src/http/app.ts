import Fastify from 'fastify';

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export function createApp() {
  const app = Fastify({ bodyLimit: 16_384, requestTimeout: 20_000 });
  app.addHook('onRequest', async (_request, reply) => {
    reply.headers({
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    });
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
    }
    const status = error && typeof error === 'object' && 'statusCode' in error &&
      typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: 'request_rejected', message: 'The request could not be accepted.' } });
    }
    return reply.code(500).send({ error: { code: 'internal_error', message: 'The service could not complete the request.' } });
  });

  app.get('/healthz', async () => ({ status: 'ok' }));
  return app;
}
