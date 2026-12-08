import assert from 'node:assert/strict';
import { test } from 'node:test';
import { U64_MAX, decimalPrice, formatUnits, parseUnits } from '../src/domain/amount.js';
import { planSplit, solveSplit } from '../src/domain/split.js';
import type { SplitInput } from '../src/domain/split.js';

const cash = (amount: string) => parseUnits(amount, 6);
const illustrative: SplitInput = {
  originalToken: 100_000n, tokenDecimals: 0, tokenMark: decimalPrice('0.005'), usdcMark: decimalPrice('1'),
  cashFloor: cash('300'), combinedTarget: cash('450'), cashCap: cash('320'), tokenCap: 30_000n,
};
const quotes = new Map([[7_500n, cash('37')], [15_000n, cash('71')], [22_500n, cash('104')], [30_000n, cash('136')]]);

test('illustrative fixture: minimum tested top-up is 314 USDC and 30,000 tokens', () => {
  const result = solveSplit(planSplit(illustrative), quotes);
  assert.equal(result.budgetUsd, '500');
  assert.deepEqual(result.selected, {
    kind: 'mixed', token: 30_000n, cash: cash('314'), extraCash: cash('14'),
    proceeds: cash('136'), combined: cash('450'), referenceUsd: '464',
  });
});

test('cash cap and cash-floor checks are separate from the reference budget', () => {
  assert.equal(solveSplit(planSplit({ ...illustrative, cashCap: cash('313.999999') }), quotes).refusal, 'no_tested_split');
  assert.equal(planSplit({ ...illustrative, cashCap: cash('299') }).refusal, 'cash_floor_above_cap');
  assert.equal(planSplit({ ...illustrative, cashFloor: cash('501'), cashCap: cash('600') }).refusal, 'cash_floor_above_budget');
});

test('rounds down using the USDC mark and rechecks after the top-up', () => {
  const plan = planSplit({
    ...illustrative, originalToken: 10n, tokenMark: decimalPrice('1'), usdcMark: decimalPrice('1.1'),
    cashFloor: cash('3'), combinedTarget: cash('8'), cashCap: cash('8'), tokenCap: 10n,
  });
  assert.deepEqual(plan.amounts, [0n, 1n, 3n, 4n, 6n]);
  const result = solveSplit(plan, new Map([[6n, cash('4')]]));
  assert.equal(result.candidates.find(({ token }) => token === 6n)?.reason, 'total_above_budget');
  assert.equal(result.candidates.find(({ token }) => token === 3n)?.reason, 'quote_unavailable');
  assert.equal(result.selected?.kind, 'stable_only');
});

test('deduplicates small quantities and tie-breaks on fewer tokens', () => {
  const plan = planSplit({ ...illustrative, tokenCap: 3n });
  assert.deepEqual(plan.amounts, [0n, 1n, 2n, 3n]);
  assert.equal(solveSplit(plan, new Map([[1n, cash('150')], [2n, cash('151')]])).selected?.token, 1n);
  assert.equal(solveSplit(plan, new Map()).selected, null);
  assert.equal(solveSplit(planSplit({ ...illustrative, cashCap: cash('450') }), new Map()).selected?.kind, 'stable_only');
});

test('amount parsing is exact at u64 boundaries and refuses precision loss', () => {
  assert.equal(parseUnits('18446744073709.551615', 6), U64_MAX);
  assert.equal(formatUnits(U64_MAX, 6), '18446744073709.551615');
  assert.equal(parseUnits(`0.${'0'.repeat(254)}1`, 255), 1n);
  for (const value of ['-1', '1e2', '01', '1,000', '0.0000001', '18446744073709.551616']) {
    assert.throws(() => parseUnits(value, 6));
  }
  assert.deepEqual(decimalPrice('2.45e-9'), { coefficient: 245n, scale: 11 });
});
