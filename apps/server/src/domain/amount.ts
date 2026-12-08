export const U64_MAX = (1n << 64n) - 1n;
export const USDC_DECIMALS = 6;

export class AmountError extends Error {}

export function rawAmount(value: string): bigint {
  if (!/^(?:0|[1-9]\d{0,19})$/.test(value)) throw new AmountError('Invalid base-unit amount.');
  const amount = BigInt(value);
  if (amount > U64_MAX) throw new AmountError('Amount exceeds the token program limit.');
  return amount;
}

export function parseUnits(value: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255 || value.length > 277 ||
    !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    throw new AmountError('Enter a nonnegative decimal without commas or exponents.');
  }
  const [whole = '', fraction = ''] = value.split('.');
  if (fraction.length > decimals) throw new AmountError(`Use at most ${decimals} decimal places.`);
  const amount = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
  if (amount > U64_MAX) throw new AmountError('Amount exceeds the token program limit.');
  return amount;
}

export function formatUnits(amount: bigint, decimals: number): string {
  if (!decimals) return amount.toString();
  const digits = amount.toString().padStart(decimals + 1, '0');
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return `${digits.slice(0, -decimals)}${fraction ? `.${fraction}` : ''}`;
}

export type Decimal = Readonly<{ coefficient: bigint; scale: number }>;

export function decimalPrice(value: string): Decimal {
  const parts = /^(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/.exec(value);
  if (!parts || value.length > 96) throw new AmountError('Invalid decimal USD mark.');
  const exponent = Number(parts[3] ?? 0);
  const fractional = parts[2] ?? '';
  const coefficient = BigInt(`${parts[1]}${fractional}`);
  if (Math.abs(exponent) > 80 || coefficient <= 0n) throw new AmountError('Invalid decimal USD mark.');
  const scale = fractional.length - exponent;
  return scale >= 0 ? { coefficient, scale } : { coefficient: coefficient * 10n ** BigInt(-scale), scale: 0 };
}
