import { setTimeout as delay } from 'node:timers/promises';
import { rawAmount } from '../domain/amount.js';
import { MAINNET_USDC, MARKET_WINDOW_MS } from './coingecko.js';
import { ProviderError, providerJson, record } from './provider.js';
import type { Fetch } from './provider.js';

export type SizeQuote = {
  source: 'Jupiter';
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  minimumOutAmount: string | null;
  estimatedAmount: string;
  observedAt: number;
  expiresAt: number;
};

const noRouteCodes = new Set(['NO_ROUTES_FOUND', 'COULD_NOT_FIND_ANY_ROUTE', 'TOKEN_NOT_TRADABLE', 'NO_ROUTE']);

export class Jupiter {
  private nextRequestAt = 0;

  constructor(private readonly apiKey?: string, private readonly fetcher: Fetch = fetch,
    private readonly now = Date.now, private readonly spacingMs = 1_100) {}

  async quote(mint: string, amount: bigint): Promise<SizeQuote> {
    const wait = Math.max(0, this.nextRequestAt - Date.now());
    if (wait > 10_000) throw new ProviderError('rate_limited', 'The quote queue is busy. Try again shortly.');
    this.nextRequestAt = Date.now() + wait + this.spacingMs;
    if (wait) await delay(wait);

    const url = new URL('https://api.jup.ag/swap/v2/order');
    url.search = new URLSearchParams({ inputMint: mint, outputMint: MAINNET_USDC, amount: amount.toString() }).toString();
    const headers: HeadersInit = { accept: 'application/json' };
    if (this.apiKey) headers['x-api-key'] = this.apiKey;
    const { data, ok } = await providerJson(this.fetcher, url, 'Jupiter', headers, true);
    const order = record(data);
    if (noRouteCodes.has(String(order.errorCode)) || noRouteCodes.has(String(order.error)) ||
      (typeof order.errorMessage === 'string' && /no routes? (found|available)|could not find any route/i.test(order.errorMessage))) {
      throw new ProviderError('no_route', 'Jupiter found no route for this exact size.');
    }
    if (!ok || order.error || order.errorCode || order.errorMessage) {
      throw new ProviderError('provider_unavailable', 'Jupiter could not quote this size.');
    }

    const invalid = () => new ProviderError('invalid_quote', 'Jupiter returned an invalid or mismatched size quote.');
    if (order.inputMint !== mint || order.outputMint !== MAINNET_USDC || order.inAmount !== amount.toString() ||
      typeof order.outAmount !== 'string' || order.transaction) throw invalid();
    let estimated: bigint;
    let threshold: bigint | null = null;
    try {
      estimated = rawAmount(order.outAmount);
      if (estimated <= 0n) throw invalid();
      if (order.otherAmountThreshold !== null && order.otherAmountThreshold !== undefined) {
        if (typeof order.otherAmountThreshold !== 'string') throw invalid();
        threshold = rawAmount(order.otherAmountThreshold);
        if (threshold <= 0n || threshold > estimated) throw invalid();
      }
    } catch { throw invalid(); }
    const observedAt = this.now();
    const providerDeadline = order.expireAt ? Date.parse(String(order.expireAt)) : Infinity;
    if (Number.isNaN(providerDeadline)) throw invalid();
    if (providerDeadline <= observedAt) throw new ProviderError('evaluation_stale', 'The Jupiter quote already expired.');
    return {
      source: 'Jupiter', inputMint: mint, outputMint: MAINNET_USDC, inAmount: amount.toString(), outAmount: order.outAmount,
      minimumOutAmount: threshold?.toString() ?? null, estimatedAmount: (threshold ?? estimated).toString(), observedAt,
      expiresAt: Math.min(observedAt + MARKET_WINDOW_MS, providerDeadline),
    };
  }
}
