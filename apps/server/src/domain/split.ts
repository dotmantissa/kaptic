import { AmountError, U64_MAX, USDC_DECIMALS, formatUnits } from './amount.js';
import type { Decimal } from './amount.js';

export type SplitInput = Readonly<{
  originalToken: bigint;
  tokenDecimals: number;
  tokenMark: Decimal;
  usdcMark: Decimal;
  cashFloor: bigint;
  combinedTarget: bigint;
  cashCap: bigint;
  tokenCap: bigint;
}>;

type SplitRefusal = 'cash_floor_above_cap' | 'cash_floor_above_budget' | 'no_tested_split';
type CandidateRefusal = 'quote_unavailable' | 'cash_above_cap' | 'total_above_budget';

export function referenceValue(amount: bigint, mark: Decimal, decimals: number): string {
  return formatUnits(amount * mark.coefficient, mark.scale + decimals);
}

export function planSplit(input: SplitInput) {
  const { originalToken, tokenDecimals, tokenMark, usdcMark, cashFloor, combinedTarget, cashCap, tokenCap } = input;
  if ([originalToken, cashFloor, combinedTarget, cashCap, tokenCap].some((amount) => amount < 0n || amount > U64_MAX) ||
    originalToken === 0n || combinedTarget === 0n || tokenMark.coefficient <= 0n || usdcMark.coefficient <= 0n) {
    throw new AmountError('Offer and target must be positive and all amounts must fit base-unit limits.');
  }
  const scale = Math.max(tokenMark.scale + tokenDecimals, usdcMark.scale + USDC_DECIMALS);
  const tokenRate = tokenMark.coefficient * 10n ** BigInt(scale - tokenMark.scale - tokenDecimals);
  const usdcRate = usdcMark.coefficient * 10n ** BigInt(scale - usdcMark.scale - USDC_DECIMALS);
  const budget = originalToken * tokenRate;
  const budgetAtFloor = budget - cashFloor * usdcRate;
  const refusal: SplitRefusal | null = cashFloor > cashCap ? 'cash_floor_above_cap'
    : budgetAtFloor < 0n ? 'cash_floor_above_budget' : null;
  const affordable = refusal ? 0n : budgetAtFloor / tokenRate;
  const maximum = tokenCap < affordable ? tokenCap : affordable;
  const amounts = refusal ? [] : [...new Set([0n, maximum / 4n, maximum / 2n, maximum * 3n / 4n, maximum])];
  return { input, amounts, refusal, scale, tokenRate, usdcRate, budget };
}

export type SplitPlan = ReturnType<typeof planSplit>;

export function solveSplit(plan: SplitPlan, estimates: ReadonlyMap<bigint, bigint>) {
  const { input, scale, tokenRate, usdcRate, budget } = plan;
  const candidates = plan.amounts.map((token) => {
    const proceeds = token === 0n ? 0n : estimates.get(token);
    if (proceeds === undefined || (token > 0n && proceeds <= 0n) || proceeds > U64_MAX) {
      return { token, proceeds: null, reason: 'quote_unavailable' as CandidateRefusal, terms: null };
    }
    const gap = input.combinedTarget - proceeds;
    const cash = gap > input.cashFloor ? gap : input.cashFloor;
    const total = cash * usdcRate + token * tokenRate;
    const reason: CandidateRefusal | null = cash > input.cashCap ? 'cash_above_cap'
      : total > budget ? 'total_above_budget' : null;
    return {
      token,
      proceeds,
      reason,
      terms: {
        kind: token === 0n ? 'stable_only' as const : 'mixed' as const,
        token,
        cash,
        extraCash: cash - input.cashFloor,
        proceeds,
        combined: cash + proceeds,
        referenceUsd: formatUnits(total, scale),
      },
    };
  });

  const feasible = candidates.flatMap(({ terms, reason }) => terms && !reason ? [terms] : []);
  feasible.sort((left, right) => left.cash !== right.cash
    ? (left.cash < right.cash ? -1 : 1) : (left.token < right.token ? -1 : left.token > right.token ? 1 : 0));
  const selected = feasible[0] ?? null;
  return { budgetUsd: formatUnits(budget, scale), candidates, selected, refusal: selected ? null : plan.refusal ?? 'no_tested_split' };
}

export type SelectedSplit = NonNullable<ReturnType<typeof solveSplit>['selected']>;
