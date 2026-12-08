export type Fetch = typeof globalThis.fetch;

export type ProviderCode = 'market_not_configured' | 'missing_price' | 'invalid_price' | 'no_pool' |
  'stale_trade' | 'no_route' | 'invalid_quote' | 'evaluation_stale' | 'rate_limited' |
  'provider_timeout' | 'provider_unavailable' | 'wrong_cluster' | 'missing_mint' | 'rpc_unavailable';

export class ProviderError extends Error {
  constructor(readonly code: ProviderCode, message: string) { super(message); }
}

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function attributes(value: unknown): Record<string, unknown>[] {
  const data = record(value).data;
  return Array.isArray(data) ? data.map((item) => record(record(item).attributes)) : [];
}

export async function providerJson(fetcher: Fetch, url: URL, provider: string, headers: HeadersInit, allowNoRoute = false) {
  const signal = AbortSignal.timeout(6_000);
  try {
    const response = await fetcher(url, { headers, signal, redirect: 'error' });
    if (response.status === 429) throw new ProviderError('rate_limited', `${provider} is rate limiting requests. Try again shortly.`);
    if (!response.ok && !(allowNoRoute && [400, 404, 422].includes(response.status))) {
      throw new ProviderError('provider_unavailable', `${provider} is unavailable.`);
    }
    return { data: await response.json() as unknown, ok: response.ok };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new ProviderError('provider_timeout', `${provider} timed out.`);
    }
    throw new ProviderError('provider_unavailable', `${provider} returned an unreadable response or could not be reached.`);
  }
}
