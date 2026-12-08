import { ProviderError } from '../adapters/provider.js';
import type { CoinGecko, MarketSnapshot } from '../adapters/coingecko.js';
import type { Jupiter, SizeQuote } from '../adapters/jupiter.js';
import { decimalPrice, rawAmount } from '../domain/amount.js';
import type { OfferTerms, Original, PayerCaps } from '../domain/offer.js';
import { planSplit, referenceValue, solveSplit } from '../domain/split.js';

type QuoteResult = { quote: SizeQuote; error: null } | { quote: null; error: ProviderError['code'] };

function quoteFailure(error: unknown): QuoteResult {
  if (!(error instanceof ProviderError)) throw error;
  return { quote: null, error: error.code };
}

export class MarketEvaluation {
  constructor(private readonly marks: Pick<CoinGecko, 'snapshot'>, private readonly quotes: Pick<Jupiter, 'quote'>,
    private readonly now = Date.now) {}

  private async review(original: Original, market: MarketSnapshot, originalQuote: QuoteResult) {
    const expiresAt = Math.min(market.expiresAt, originalQuote.quote?.expiresAt ?? Infinity);
    if (expiresAt <= this.now()) throw new ProviderError('evaluation_stale', 'Market data expired while evaluating. Refresh before reviewing.');
    return {
      market,
      originalReferenceUsd: referenceValue(rawAmount(original.tokenRaw), decimalPrice(market.tokenPriceUsd), original.tokenDecimals),
      originalQuote,
      expiresAt,
    };
  }

  private quote(mint: string, amount: bigint): Promise<QuoteResult> {
    return this.quotes.quote(mint, amount).then((quote): QuoteResult => ({ quote, error: null }), quoteFailure);
  }

  async preview(original: Original) {
    const snapshot = await this.marks.snapshot(original.mint);
    return this.review(original, snapshot, await this.quote(original.mint, rawAmount(original.tokenRaw)));
  }

  async evaluate(offer: OfferTerms, caps: PayerCaps) {
    const market = await this.marks.snapshot(offer.mint);
    const originalToken = rawAmount(offer.tokenRaw);
    const plan = planSplit({
      originalToken, tokenDecimals: offer.tokenDecimals, tokenMark: decimalPrice(market.tokenPriceUsd),
      usdcMark: decimalPrice(market.usdcPriceUsd), cashFloor: rawAmount(offer.cashFloorRaw),
      combinedTarget: rawAmount(offer.combinedTargetRaw), cashCap: rawAmount(caps.cashCapRaw), tokenCap: rawAmount(caps.tokenCapRaw),
    });
    const results = new Map<bigint, QuoteResult>();
    for (const amount of new Set([originalToken, ...plan.amounts])) {
      if (amount > 0n) results.set(amount, await this.quote(offer.mint, amount));
    }
    const estimates = new Map<bigint, bigint>();
    for (const [amount, { quote }] of results) if (quote) estimates.set(amount, rawAmount(quote.estimatedAmount));
    const result = solveSplit(plan, estimates);
    const review = await this.review(offer, market, results.get(originalToken)!);
    const expiresAt = Math.min(review.expiresAt, ...[...results.values()].flatMap(({ quote }) => quote ? [quote.expiresAt] : []));
    if (expiresAt <= this.now()) throw new ProviderError('evaluation_stale', 'Quotes expired while evaluating. Refresh before reviewing.');
    return {
      ...review,
      expiresAt,
      refusal: result.refusal,
      selected: result.selected && {
        kind: result.selected.kind, tokenRaw: result.selected.token.toString(), cashRaw: result.selected.cash.toString(),
        extraCashRaw: result.selected.extraCash.toString(), proceedsRaw: result.selected.proceeds.toString(),
        combinedRaw: result.selected.combined.toString(), referenceUsd: result.selected.referenceUsd,
        quote: results.get(result.selected.token)?.quote ?? null,
      },
      candidates: result.candidates.map(({ token, proceeds, reason, terms }) => ({
        tokenRaw: token.toString(), proceedsRaw: proceeds?.toString() ?? null, cashRaw: terms?.cash.toString() ?? null,
        referenceUsd: terms?.referenceUsd ?? null, reason, quote: results.get(token) ?? null,
      })),
    };
  }
}

export type MarketReview = Awaited<ReturnType<MarketEvaluation['preview']>>;
export type Evaluation = Awaited<ReturnType<MarketEvaluation['evaluate']>>;
