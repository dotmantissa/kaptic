function configuredOrigin(value?: string): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    const local = ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname)
    if (
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      !(url.protocol === 'https:' || (typeof __DEV__ !== 'undefined' && __DEV__ && local && url.protocol === 'http:'))
    )
      return null
    return url.origin
  } catch {
    return null
  }
}

export const publicOrigin = configuredOrigin(process.env.EXPO_PUBLIC_KAPTIC_API_ORIGIN)

export type Quote = { estimatedAmount: string; observedAt: number }
export type Review = {
  originalReferenceUsd: string
  originalQuote: { quote: Quote | null; error: string | null }
  market: {
    source: 'CoinGecko API'
    tokenPriceUsd: string
    usdcPriceUsd: string
    pool: { address: string }
    observedAt: number
    tradeAt: number
  }
  expiresAt: number
}
export type Split = {
  kind: 'mixed' | 'stable_only'
  tokenRaw: string
  cashRaw: string
  extraCashRaw: string
  proceedsRaw: string
  combinedRaw: string
  referenceUsd: string
}
export type Proposal = Review & { id: string; payer: string; selected: Split | null; refusal: string | null }
export type Invoice = {
  id: string
  network: 'solana:devnet'
  payer: string
  recipient: string
  reference: string
  expiresAt: number
  state: 'ready' | 'pending' | 'paid' | 'needs_review' | 'expired'
  signature: string | null
  reviewReason: string | null
  legs: { kind: 'usdc_test' | 'payout_test'; mint: string; decimals: number; amountRaw: string }[]
  receipt: { signature: string; slot: number; blockTime: number } | null
}
export type Offer = {
  id: string
  original: { tokenDecimals: number; mint: string; tokenRaw: string; recipient: string }
  proposal: Proposal | null
  invoice: Invoice | null
}

export async function request<Result>(path: string, options?: { body?: unknown; approval?: string }): Promise<Result> {
  if (!publicOrigin) throw new Error('Set a public HTTPS API origin before building Kaptic.')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 39_000)
  const method = options ? 'POST' : 'GET'
  try {
    const response = await fetch(`${publicOrigin}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        ...(options?.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options?.approval ? { authorization: `Bearer ${options.approval}` } : {}),
      },
      ...(options?.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error?.message || 'The service could not complete the request.')
    return data as Result
  } finally {
    clearTimeout(timeout)
  }
}
