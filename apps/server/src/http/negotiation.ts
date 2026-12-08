import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { NATIVE_MINT } from '@solana/spl-token';
import { MAINNET_USDC } from '../adapters/coingecko.js';
import { validAddress } from '../adapters/solana.js';
import type { PinnedRpc } from '../adapters/solana.js';
import type { ProposalRecord, Store } from '../adapters/store.js';
import type { Config } from '../config.js';
import { USDC_DECIMALS, parseUnits } from '../domain/amount.js';
import type { Invoice, PaymentLeg } from '../domain/payment.js';
import type { MarketEvaluation } from '../services/evaluate.js';
import { HttpError } from './error.js';
import { fields, idParam } from './input.js';

export type NegotiationDeps = {
  store: Store;
  market: Pick<MarketEvaluation, 'preview' | 'evaluate'>;
  mainnet: Pick<PinnedRpc, 'mintDecimals'>;
  devnet: Pick<PinnedRpc, 'mintDecimals'>;
  now: () => number;
};

const id = () => randomBytes(18).toString('base64url');
const hash = (value: string) => createHash('sha256').update(value).digest();
const missing = () => new HttpError(404, 'not_found', 'This offer, proposal, or invoice was not found.');
const frozen = () => new HttpError(409, 'offer_frozen', 'An invoice already exists. Create a new offer to negotiate again.');
const quoteLimit = { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } };
const writeLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

function positive(value: string, decimals: number): string {
  const amount = parseUnits(value, decimals);
  if (amount === 0n) throw new HttpError(400, 'invalid_amount', 'Offer amount and estimated target must be positive.');
  return amount.toString();
}

function wallet(value: string): string {
  if (!validAddress(value, true)) throw new HttpError(400, 'invalid_wallet', 'Connect a valid Solana wallet address.');
  return value;
}

function publicProposal(proposal: ProposalRecord | null) {
  if (!proposal) return null;
  const { candidates, ...evaluation } = proposal.evaluation;
  return { id: proposal.id, payer: proposal.payer, ...evaluation };
}

export function invoiceView(invoice: Invoice, now: number): Invoice {
  return invoice.state === 'ready' && now >= invoice.expiresAt ? { ...invoice, state: 'expired' } : invoice;
}

export async function registerNegotiation(app: FastifyInstance, config: Config, deps: NegotiationDeps) {
  const { store, market, mainnet, devnet, now } = deps;
  async function normalizeOriginal(mint: string, quantity: string) {
    if (!config.payoutMint) throw new HttpError(503, 'market_pair_not_configured', 'This server has not configured a demo payout mint.');
    if (mint === MAINNET_USDC || mint !== config.payoutMint || !validAddress(mint)) {
      throw new HttpError(422, 'unsupported_mint', 'This exact mainnet mint is not the supported demo payout mint.');
    }
    const [tokenDecimals, usdcDecimals] = await Promise.all([mainnet.mintDecimals(mint), mainnet.mintDecimals(MAINNET_USDC)]);
    if (usdcDecimals !== USDC_DECIMALS) throw new HttpError(503, 'invalid_mapping', 'Mainnet USDC mint metadata did not match.');
    return { mint, tokenDecimals, tokenRaw: positive(quantity, tokenDecimals) };
  }

  app.get('/settings', async () => ({ marketMint: config.payoutMint ?? null, pricingNetwork: 'solana:mainnet', settlementNetwork: 'solana:devnet' }));

  app.post('/market/preview', quoteLimit, async (request) => {
    const { mint, quantity } = fields(request.body, ['mint', 'quantity']);
    return market.preview(await normalizeOriginal(mint, quantity));
  });

  app.post('/offers', writeLimit, async (request, reply) => {
    const input = fields(request.body, ['mint', 'quantity', 'cashFloor', 'combinedTarget', 'recipient']);
    const recipient = wallet(input.recipient);
    const cashFloorRaw = parseUnits(input.cashFloor, USDC_DECIMALS).toString();
    const combinedTargetRaw = positive(input.combinedTarget, USDC_DECIMALS);
    const original = await normalizeOriginal(input.mint, input.quantity);
    const offerId = id();
    const approvalToken = randomBytes(32).toString('base64url');
    await store.insertOffer({ id: offerId, approvalHash: hash(approvalToken), createdAt: now(),
      terms: { ...original, cashFloorRaw, combinedTargetRaw, recipient } });
    return reply.code(201).send({ offerId, approvalToken, shareUrl: `${config.publicOrigin}/p/${offerId}` });
  });

  app.get('/offers/:id', async (request) => {
    const offer = await store.offer(idParam(request.params));
    if (!offer) throw missing();
    const { cashFloorRaw, combinedTargetRaw, ...original } = offer.terms;
    const invoice = await store.offerInvoice(offer.id);
    const proposal = invoice ? await store.proposal(invoice.proposalId) : await store.latestProposal(offer.id);
    return { id: offer.id, original, proposal: publicProposal(proposal), invoice: invoice && invoiceView(invoice, now()) };
  });

  app.post('/offers/:id/proposals', quoteLimit, async (request, reply) => {
    const offer = await store.offer(idParam(request.params));
    if (!offer) throw missing();
    if (await store.offerInvoice(offer.id)) throw frozen();
    const input = fields(request.body, ['cashCap', 'tokenCap', 'payer']);
    const payer = wallet(input.payer);
    if (payer === offer.terms.recipient) throw new HttpError(422, 'same_wallet', 'Use a different devnet wallet for the payer.');
    const evaluation = await market.evaluate(offer.terms, {
      cashCapRaw: parseUnits(input.cashCap, USDC_DECIMALS).toString(),
      tokenCapRaw: parseUnits(input.tokenCap, offer.terms.tokenDecimals).toString(),
    });
    const proposal: ProposalRecord = { id: id(), offerId: offer.id, payer, evaluation, createdAt: now() };
    if (!await store.atomic((session) => session.insertProposal(proposal))) throw frozen();
    return reply.code(201).send({ id: proposal.id, payer, ...evaluation });
  });

  app.post('/proposals/:id/approve', writeLimit, async (request) => {
    const proposal = await store.proposal(idParam(request.params));
    const offer = proposal && await store.offer(proposal.offerId);
    if (!proposal || !offer) throw missing();
    const capability = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
    if (!capability || !timingSafeEqual(hash(capability), offer.approvalHash)) {
      throw new HttpError(403, 'approval_required', 'Only the app that created the offer can approve it.');
    }
    const existing = await store.offerInvoice(offer.id);
    if (existing) {
      if (existing.proposalId !== proposal.id) throw frozen();
      return invoiceView(existing, now());
    }
    const latest = publicProposal(proposal)!;
    if (!latest.selected) throw new HttpError(422, 'no_tested_split', 'No tested split meets both limits.');
    const enforceFresh = () => {
      if (now() >= latest.expiresAt) throw new HttpError(409, 'proposal_stale', 'Terms expired. Request a fresh proposal and review it before approving.');
    };
    enforceFresh();
    const usdcMint = config.devnetUsdcMint;
    const payoutMint = config.devnetPayoutMint;
    if (!usdcMint || !payoutMint || !validAddress(usdcMint) || !validAddress(payoutMint) || usdcMint === payoutMint ||
      payoutMint === offer.terms.mint || [usdcMint, payoutMint].some((mint) => mint === MAINNET_USDC || mint === NATIVE_MINT.toBase58()) ||
      config.payoutMint !== offer.terms.mint) {
      throw new HttpError(503, 'invalid_mapping', 'Matching devnet test mints have not been configured.');
    }
    const [cashDecimals, tokenDecimals] = await Promise.all([devnet.mintDecimals(usdcMint), devnet.mintDecimals(payoutMint)]);
    if (cashDecimals !== USDC_DECIMALS || tokenDecimals !== offer.terms.tokenDecimals) {
      throw new HttpError(503, 'invalid_mapping', 'The devnet mint decimals do not match the approved mainnet denominations.');
    }
    const { id: proposalId, payer, selected, ...marketReview } = latest;
    const legs: PaymentLeg[] = [
      { kind: 'usdc_test', mint: usdcMint, decimals: cashDecimals, amountRaw: selected.cashRaw },
      { kind: 'payout_test', mint: payoutMint, decimals: tokenDecimals, amountRaw: selected.tokenRaw },
    ];
    return store.atomic(async (session) => {
      const concurrent = await session.offerInvoice(offer.id);
      if (concurrent) {
        if (concurrent.proposalId !== proposal.id) throw frozen();
        return invoiceView(concurrent, now());
      }
      enforceFresh();
      const issuedAt = now();
      return session.insertInvoice({ id: id(), reference: `kaptic:${id()}`, offerId: offer.id, proposalId, payer,
        recipient: offer.terms.recipient, network: 'solana:devnet', legs: legs.filter(({ amountRaw }) => amountRaw !== '0'),
        pricing: { ...marketReview, selected }, issuedAt, expiresAt: issuedAt + 15 * 60_000 });
    });
  });

  app.get('/invoices/:id', async (request) => {
    const invoice = await store.invoice(idParam(request.params));
    if (!invoice) throw missing();
    return invoiceView(invoice, now());
  });
}
