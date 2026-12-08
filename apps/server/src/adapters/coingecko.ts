import { decimalPrice } from '../domain/amount.js';
import { ProviderError, attributes, providerJson, record } from './provider.js';
import type { Fetch } from './provider.js';

export const MAINNET_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const MARKET_WINDOW_MS = 60_000;
export const RECENT_TRADE_MS = 15 * 60_000;

export type MarketSnapshot = {
  source: 'CoinGecko API';
  network: 'solana:mainnet';
  mint: string;
  usdcMint: string;
  tokenPriceUsd: string;
  usdcPriceUsd: string;
  pool: { address: string; name: string | null; reserveUsd: string | null };
  tradeAt: number;
  observedAt: number;
  expiresAt: number;
};

function usdMark(value: unknown): string {
  if (value === undefined || value === null) throw new ProviderError('missing_price', 'CoinGecko has no mark for one of these mints.');
  if (typeof value !== 'string') throw new ProviderError('invalid_price', 'CoinGecko did not return an exact decimal mark.');
  try { decimalPrice(value); } catch { throw new ProviderError('invalid_price', 'CoinGecko returned an invalid mark.'); }
  return value;
}

export class CoinGecko {
  constructor(private readonly apiKey?: string, private readonly fetcher: Fetch = fetch, private readonly now = Date.now) {}

  async snapshot(mint: string): Promise<MarketSnapshot> {
    if (!this.apiKey) throw new ProviderError('market_not_configured', 'CoinGecko Analyst access is not configured.');
    const base = 'https://pro-api.coingecko.com/api/v3/onchain/';
    const tokenPath = `networks/solana/tokens/${encodeURIComponent(mint)}`;
    const get = (path: string) => providerJson(this.fetcher, new URL(path, base), 'CoinGecko', {
      'x-cg-pro-api-key': this.apiKey!, accept: 'application/json',
    });
    const [prices, pools, trades] = await Promise.all([
      get(`simple/networks/solana/token_price/${encodeURIComponent(mint)},${MAINNET_USDC}`)
        .then(({ data }) => ({ data, receivedAt: this.now() })),
      get(`${tokenPath}/pools`),
      get(`${tokenPath}/trades`),
    ]);
    const marks = record(record(record(prices.data).data).attributes).token_prices;
    const tokenPriceUsd = usdMark(record(marks)[mint]);
    const usdcPriceUsd = usdMark(record(marks)[MAINNET_USDC]);
    const pool = attributes(pools.data).find(({ address }) => typeof address === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address));
    if (!pool) throw new ProviderError('no_pool', 'CoinGecko has no pool evidence for this mint.');
    const now = this.now();
    const tradeAt = attributes(trades.data).reduce((latest, trade) => {
      const timestamp = typeof trade.block_timestamp === 'string' ? Date.parse(trade.block_timestamp) : NaN;
      return timestamp <= now && timestamp > latest ? timestamp : latest;
    }, 0);
    if (!tradeAt || now - tradeAt >= RECENT_TRADE_MS) {
      throw new ProviderError('stale_trade', 'CoinGecko has no trade in the last 15 minutes for this mint.');
    }
    return {
      source: 'CoinGecko API', network: 'solana:mainnet', mint, usdcMint: MAINNET_USDC,
      tokenPriceUsd, usdcPriceUsd,
      pool: { address: pool.address as string, name: typeof pool.name === 'string' ? pool.name : null,
        reserveUsd: typeof pool.reserve_in_usd === 'string' ? pool.reserve_in_usd : null },
      tradeAt, observedAt: prices.receivedAt, expiresAt: Math.min(prices.receivedAt + MARKET_WINDOW_MS, tradeAt + RECENT_TRADE_MS),
    };
  }
}
