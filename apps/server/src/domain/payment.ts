import type { Evaluation } from '../services/evaluate.js';

export type PaymentLeg = {
  kind: 'usdc_test' | 'payout_test';
  mint: string;
  decimals: number;
  amountRaw: string;
};

export type InvoiceTerms = {
  id: string;
  offerId: string;
  proposalId: string;
  network: 'solana:devnet';
  reference: string;
  payer: string;
  recipient: string;
  legs: PaymentLeg[];
  pricing: Omit<Evaluation, 'candidates' | 'selected'> & { selected: NonNullable<Evaluation['selected']> };
  issuedAt: number;
  expiresAt: number;
};

export type Receipt = {
  signature: string;
  network: 'solana:devnet';
  commitment: 'confirmed';
  slot: number;
  blockTime: number;
};

export type InvoiceState = 'ready' | 'pending' | 'paid' | 'expired' | 'needs_review';
export type Invoice = InvoiceTerms & {
  state: InvoiceState;
  signature: string | null;
  receipt: Receipt | null;
  reviewReason: string | null;
};
