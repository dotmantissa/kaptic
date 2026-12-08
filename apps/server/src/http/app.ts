import Fastify from 'fastify';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { CoinGecko } from '../adapters/coingecko.js';
import { openPostgres, openSqlite } from '../adapters/database.js';
import { DevnetSettlement } from '../adapters/devnet.js';
import { Jupiter } from '../adapters/jupiter.js';
import { ProviderError } from '../adapters/provider.js';
import { PinnedRpc } from '../adapters/solana.js';
import { Store } from '../adapters/store.js';
import type { Config } from '../config.js';
import { AmountError } from '../domain/amount.js';
import { MarketEvaluation } from '../services/evaluate.js';
import { HttpError } from './error.js';
import { registerNegotiation } from './negotiation.js';
import type { NegotiationDeps } from './negotiation.js';
import { registerLanding, registerPayer } from './pages.js';
import { registerSettlement } from './settlement.js';
import type { Settlement } from './settlement.js';

export const serverOptions: FastifyServerOptions = { bodyLimit: 16_384, requestTimeout: 40_000, trustProxy: ['127.0.0.1', '::1'] };

export function createApp(config: Config, overrides: Partial<NegotiationDeps & { settlement: Settlement; server: FastifyInstance }> = {}) {
  const app = overrides.server ?? Fastify(serverOptions);
  const store = overrides.store ?? new Store(config.databaseUrl ? openPostgres(config.databaseUrl) : openSqlite(config.databasePath));
  const devnet = new PinnedRpc(config.devnetRpc, 'devnet');
  const deps: NegotiationDeps = {
    store,
    market: overrides.market ?? new MarketEvaluation(new CoinGecko(config.coinGeckoKey), new Jupiter(config.jupiterKey)),
    mainnet: overrides.mainnet ?? new PinnedRpc(config.mainnetRpc, 'mainnet'),
    devnet: overrides.devnet ?? devnet,
    now: overrides.now ?? Date.now,
  };
  app.addHook('onReady', async () => store.ready());
  app.addHook('onClose', async () => store.close());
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
    if (error instanceof AmountError) {
      return reply.code(400).send({ error: { code: 'invalid_amount', message: error.message } });
    }
    if (error instanceof ProviderError) {
      const status = error.code === 'rate_limited' ? 429
        : ['missing_price', 'invalid_price', 'no_pool', 'stale_trade', 'missing_mint'].includes(error.code) ? 422
          : error.code === 'evaluation_stale' ? 409 : 503;
      return reply.code(status).send({ error: { code: error.code, message: error.message } });
    }
    const status = error && typeof error === 'object' && 'statusCode' in error &&
      typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 400 && status < 500) {
      if (status === 429) return reply.code(429).send({ error: { code: 'rate_limited', message: 'Too many requests. Try again shortly.' } });
      return reply.code(status).send({ error: { code: 'request_rejected', message: 'The request could not be accepted.' } });
    }
    return reply.code(500).send({ error: { code: 'internal_error', message: 'The service could not complete the request.' } });
  });

  app.get('/healthz', async () => ({ status: 'ok' }));
  registerLanding(app, config.apkDownloadUrl);
  registerPayer(app);
  app.register(async (api) => {
    await api.register(rateLimit, { global: false });
    await registerNegotiation(api, config, deps);
    registerSettlement(api, store, overrides.settlement ?? new DevnetSettlement(devnet), deps.now);
  });
  return app;
}
