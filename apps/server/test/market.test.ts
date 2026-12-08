import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CoinGecko, MAINNET_USDC, RECENT_TRADE_MS } from '../src/adapters/coingecko.js';
import { Jupiter } from '../src/adapters/jupiter.js';
import { ProviderError } from '../src/adapters/provider.js';
import { PinnedRpc } from '../src/adapters/solana.js';
import { MarketEvaluation } from '../src/services/evaluate.js';

const now = Date.parse('2026-12-08T12:00:00Z');
const mint = 'So11111111111111111111111111111111111111112';
const pool = '11111111111111111111111111111111';
const snapshotClient = (marks: Record<string, unknown>, tradeAt = now - 5_000, poolAddress: string | null = pool) =>
  new CoinGecko('fixture-key', async (input, init) => {
    assert.equal(new Headers(init?.headers).get('x-cg-pro-api-key'), 'fixture-key');
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/pools')) return Response.json({ data: poolAddress ? [{ attributes: { address: poolAddress } }] : [] });
    if (path.endsWith('/trades')) return Response.json({ data: [{ attributes: { block_timestamp: new Date(tradeAt).toISOString() } }] });
    return Response.json({ data: { attributes: { token_prices: marks } } });
  }, () => now);

const code = (expected: string) => (error: unknown) => error instanceof ProviderError && error.code === expected;
const validMarks = { [mint]: '0.005', [MAINNET_USDC]: '1.00' };

test('CoinGecko keeps exact marks and rejects missing price, malformed price, no pool and stale trade', async () => {
  const snapshot = await snapshotClient(validMarks).snapshot(mint);
  assert.equal(snapshot.tokenPriceUsd, '0.005');
  assert.equal(snapshot.usdcPriceUsd, '1.00');
  assert.equal(snapshot.pool.address, pool);
  assert.equal(snapshot.tradeAt, now - 5_000);
  await assert.rejects(snapshotClient({ [MAINNET_USDC]: '1' }).snapshot(mint), code('missing_price'));
  await assert.rejects(snapshotClient({ ...validMarks, [mint]: -1 }).snapshot(mint), code('invalid_price'));
  await assert.rejects(snapshotClient(validMarks, now, null).snapshot(mint), code('no_pool'));
  await assert.rejects(snapshotClient(validMarks, now - RECENT_TRADE_MS).snapshot(mint), code('stale_trade'));
  await assert.rejects(new CoinGecko().snapshot(mint), code('market_not_configured'));
});

const validOrder = { inputMint: mint, outputMint: MAINNET_USDC, inAmount: '20', outAmount: '71', otherAmountThreshold: '70' };
const jupiter = (order: unknown, status = 200) => new Jupiter(undefined, async (input) => {
  const url = new URL(String(input));
  assert.equal(url.searchParams.get('amount'), '20');
  assert.equal(url.searchParams.has('taker'), false);
  return Response.json(order, { status });
}, () => now, 0);

test('Jupiter uses the lower threshold, caps freshness, and rejects wrong size or invalid threshold', async () => {
  const quote = await jupiter({ ...validOrder, expireAt: new Date(now + 5_000).toISOString() }).quote(mint, 20n);
  assert.equal(quote.estimatedAmount, '70');
  assert.equal(quote.expiresAt, now + 5_000);
  await assert.rejects(jupiter({ ...validOrder, inAmount: '21' }).quote(mint, 20n), code('invalid_quote'));
  await assert.rejects(jupiter({ ...validOrder, otherAmountThreshold: '72' }).quote(mint, 20n), code('invalid_quote'));
  await assert.rejects(jupiter({ ...validOrder, outAmount: '0' }).quote(mint, 20n), code('invalid_quote'));
});

test('no route, provider throttle, outage, and timeout are distinguishable', async () => {
  await assert.rejects(jupiter({ errorCode: 'NO_ROUTES_FOUND' }, 422).quote(mint, 20n), code('no_route'));
  await assert.rejects(jupiter({}, 429).quote(mint, 20n), code('rate_limited'));
  await assert.rejects(jupiter({}, 503).quote(mint, 20n), code('provider_unavailable'));
  const timeout = new Jupiter(undefined, async () => { throw new DOMException('timeout', 'TimeoutError'); }, () => now, 0);
  await assert.rejects(timeout.quote(mint, 20n), code('provider_timeout'));
});

test('evaluation deduplicates exact sizes and never substitutes zero for an unavailable original quote', async () => {
  const sizes: bigint[] = [];
  const evaluation = new MarketEvaluation(snapshotClient(validMarks), {
    async quote(_mint, amount) { sizes.push(amount); throw new ProviderError('no_route', 'Fixture: no route'); },
  }, () => now);
  const result = await evaluation.evaluate({ mint, tokenDecimals: 0, tokenRaw: '3',
    recipient: pool, cashFloorRaw: '0', combinedTargetRaw: '5000' }, { cashCapRaw: '5000', tokenCapRaw: '3' });
  assert.deepEqual(sizes, [3n, 1n, 2n]);
  assert.deepEqual(result.originalQuote, { quote: null, error: 'no_route' });
  assert.equal(result.selected?.kind, 'stable_only');
  assert.equal(result.originalReferenceUsd, '0.015');
});

test('an RPC configured for the wrong cluster never becomes ready', async () => {
  const rpc = new PinnedRpc('http://127.0.0.1:8899', 'devnet');
  rpc.connection.getGenesisHash = async () => 'other-network';
  await assert.rejects(rpc.ready(), code('wrong_cluster'));
});
