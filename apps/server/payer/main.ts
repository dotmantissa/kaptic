import { registerMwa } from '@solana-mobile/wallet-standard-mobile';
import type { SolanaSignAndSendTransactionFeature, SolanaSignTransactionFeature } from '@solana/wallet-standard-features';
import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/base';
import type { StandardConnectFeature } from '@wallet-standard/features';
import bs58 from 'bs58';
import type { Original } from '../src/domain/offer.js';
import type { Invoice } from '../src/domain/payment.js';
import type { Evaluation } from '../src/services/evaluate.js';

type Proposal = Omit<Evaluation, 'candidates'> & { id: string; payer: string };
type Offer = { id: string; original: Original & { recipient: string }; proposal: Proposal | null; invoice: Invoice | null };
type SignedCheck = { invoice: Invoice; result: 'paid' | 'pending' | 'needs_review'; reason: string | null };
type WalletFeatures = Partial<StandardConnectFeature & SolanaSignTransactionFeature & SolanaSignAndSendTransactionFeature>;

const chain = 'solana:devnet';
const offerId = location.pathname.split('/').at(-1) ?? '';
const storageKey = `kaptic:signature:${offerId}`;
const get = <ElementType extends HTMLElement>(id: string) => document.getElementById(id) as ElementType;
const status = get('status');
const problem = get('problem');
const walletSelect = get<HTMLSelectElement>('wallet');
const connect = get<HTMLButtonElement>('connect');
const propose = get<HTMLButtonElement>('propose-button');
const pay = get<HTMLButtonElement>('pay');
const verify = get<HTMLButtonElement>('verify');
const retry = get<HTMLButtonElement>('retry');
let wallets: Wallet[] = [];
let connected: { wallet: Wallet; account: WalletAccount } | null = null;
let offer: Offer | null = null;
let busy = false;
let sessionSignature = sessionStorage.getItem(storageKey);
let tested: { id: string; candidates: Evaluation['candidates'] } | null = null;

const walletFeatures = (wallet: Wallet) => wallet.features as WalletFeatures;

async function api<Result>(path: string, body?: unknown): Promise<Result> {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(39_000),
    ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  if (response.status === 404) throw new Error('This offer or invoice was not found. Check the link.');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? 'Kaptic could not complete the request.');
  return data as Result;
}

function amount(raw: string, decimals = 6) {
  const digits = raw.padStart(decimals + 1, '0');
  const whole = (decimals ? digits.slice(0, -decimals) : digits).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, '') : '';
  return fraction ? `${whole}.${fraction}` : whole;
}

function rows(id: string, fields: [string, string, string?][]) {
  get(id).replaceChildren(...fields.flatMap(([name, value, className]) => {
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = name;
    detail.textContent = value;
    if (className) detail.className = className;
    return [term, detail];
  }));
}

const asTime = (value: number) => new Date(value).toLocaleString();
const quoteUnavailable = (code: string | null) => code === 'no_route' ? 'Unavailable · no route' : 'Unavailable · try again';

function render() {
  get('account').textContent = connected ? `Connected · ${connected.account.address}` : 'No wallet connected.';
  connect.disabled = busy || !wallets.length;
  propose.disabled = busy || !connected;
  get<HTMLButtonElement>('refresh').disabled = busy;
  if (!offer) return;
  const { original, invoice, proposal } = offer;
  get('original').hidden = false;
  get('wallet-panel').hidden = Boolean(invoice && invoice.state !== 'ready');
  get('caps').hidden = Boolean(invoice);
  get('review').hidden = !proposal;
  get('payment').hidden = !invoice;
  rows('original-terms', [['Amount', `${amount(original.tokenRaw, original.tokenDecimals)} tokens`],
    ['Mainnet mint', original.mint], ['Devnet recipient', original.recipient]]);
  if (proposal) {
    const { market, originalReferenceUsd, originalQuote, selected } = proposal;
    const originalEstimate = originalQuote.quote ? `${amount(originalQuote.quote.estimatedAmount)} USDC` : quoteUnavailable(originalQuote.error);
    const fields: [string, string, string?][] = [['Original reference value', `$${originalReferenceUsd}`], ['At original size', originalEstimate, 'estimate']];
    if (selected) fields.push(['Direct USDC', `${amount(selected.cashRaw)} USDC`, 'direct'],
      ['Token leg', `${amount(selected.tokenRaw, original.tokenDecimals)} tokens`], ['Above cash minimum', `${amount(selected.extraCashRaw)} USDC`],
      ['Estimated total', `${amount(selected.combinedRaw)} USDC · not guaranteed`, 'estimate'],
      ['Reference cost', `$${selected.referenceUsd}`], ['Payer', proposal.payer]);
    else fields.push(['Decision', proposal.refusal === 'cash_floor_above_cap' ? 'The USDC cap is below the cash minimum.' :
      proposal.refusal === 'cash_floor_above_budget' ? 'The cash minimum exceeds the reference budget.' : 'No tested split meets both limits.']);
    rows('proposal-terms', fields);
    rows('market-evidence', [['Solana mainnet mark', `$${market.tokenPriceUsd} per token · CoinGecko API`],
      ['USDC mark', `$${market.usdcPriceUsd} · CoinGecko API`], ['Observed', asTime(market.observedAt)],
      ['Last trade', asTime(market.tradeAt)], ['Pool', market.pool.address], ['Quote expires', asTime(proposal.expiresAt)]]);
    get('candidates').hidden = tested?.id !== proposal.id || !tested.candidates.length;
    if (tested?.id === proposal.id) rows('candidate-terms', tested.candidates.map((candidate) => [
      candidate.tokenRaw === '0' ? 'USDC only' : `${amount(candidate.tokenRaw, original.tokenDecimals)} tokens`,
      candidate.reason === 'cash_above_cap' ? 'USDC needed exceeds your cap' : candidate.reason === 'total_above_budget'
        ? 'Reference cost exceeds the offer budget' : candidate.reason === 'quote_unavailable'
          ? `Quote unavailable · ${candidate.quote?.error?.replaceAll('_', ' ') ?? 'try again'}` : 'Fits both limits',
    ]));
  }
  status.textContent = !invoice && proposal?.selected ? Date.now() >= proposal.expiresAt
    ? 'Proposal expired. Find a fresh split and ask the recipient to approve it.' : 'Waiting for the recipient to approve these exact terms.'
    : invoice ? 'The approved invoice is fixed. Its market estimates are historical.' : 'Connect a wallet and set your payment limits.';
  if (!invoice) return;
  rows('payment-terms', [...invoice.legs.map((leg): [string, string] => [leg.kind === 'usdc_test' ? 'Test USDC' : 'Test payout token',
    `${amount(leg.amountRaw, leg.decimals)} · ${leg.mint}`]), ['Recipient', invoice.recipient], ['Payer', invoice.payer],
    ['Payment deadline', asTime(invoice.expiresAt)], ['Invoice reference', invoice.reference]]);
  const signature = invoice.signature ?? sessionSignature;
  get('receipt-status').textContent = invoice.state === 'paid' ? `Paid · verified on devnet${invoice.reviewReason ? ' · additional payment needs review' : ''}` :
    invoice.state === 'needs_review' ? `Needs review · ${invoice.reviewReason?.replaceAll('_', ' ') ?? 'check the receipt'}` :
    signature ? 'Pending verification. Do not send another payment.' : invoice.state === 'expired' ? 'Expired. Ask the recipient for a new offer.' : 'Ready to sign.';
  pay.hidden = invoice.state !== 'ready' || Boolean(signature);
  pay.disabled = busy || connected?.account.address !== invoice.payer;
  verify.hidden = !signature || invoice.state === 'paid';
  verify.disabled = busy;
  retry.hidden = invoice.state !== 'pending';
  retry.disabled = busy;
  const explorer = get<HTMLAnchorElement>('explorer');
  explorer.hidden = !invoice.receipt;
  if (invoice.receipt) explorer.href = `https://explorer.solana.com/tx/${encodeURIComponent(invoice.receipt.signature)}?cluster=devnet`;
}

function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  problem.hidden = true;
  render();
  void action().catch((error: unknown) => {
    problem.textContent = error instanceof Error ? error.message : 'The request did not complete. Try again.';
    problem.hidden = false;
  }).finally(() => { busy = false; render(); });
}

async function refresh() { offer = await api<Offer>(`/offers/${offerId}`); }
const registry = getWallets();

function updateWallets() {
  wallets = registry.get().filter((wallet) => wallet.chains.includes(chain) && walletFeatures(wallet)['standard:connect'] &&
    (walletFeatures(wallet)['solana:signTransaction']?.supportedTransactionVersions.includes('legacy') ||
      walletFeatures(wallet)['solana:signAndSendTransaction']?.supportedTransactionVersions.includes('legacy')));
  if (connected && !wallets.includes(connected.wallet)) connected = null;
  const previous = walletSelect.selectedOptions[0]?.textContent;
  walletSelect.replaceChildren(...wallets.map((wallet, index) => new Option(wallet.name, String(index), false, wallet.name === previous)));
  if (!wallets.length) walletSelect.append(new Option('No compatible wallet detected', ''));
  walletSelect.disabled = !wallets.length;
  render();
}

registry.on('register', updateWallets);
registry.on('unregister', updateWallets);
if (window.isSecureContext) registerMwa({ appIdentity: { name: 'Kaptic', uri: location.origin }, chains: [chain] });
updateWallets();

connect.addEventListener('click', () => run(async () => {
  const wallet = wallets[Number(walletSelect.value)];
  const feature = wallet && walletFeatures(wallet)['standard:connect'];
  if (!wallet || !feature) throw new Error('Open this HTTPS link in Android Chrome with a devnet-capable wallet installed.');
  const result = await feature.connect();
  const account = result.accounts.find((item) => item.chains.includes(chain));
  if (!account) throw new Error('Connect a Solana devnet account.');
  connected = { wallet, account };
}));

get<HTMLFormElement>('propose').addEventListener('submit', (event) => {
  event.preventDefault();
  const values = new FormData(event.currentTarget as HTMLFormElement);
  run(async () => {
    if (!connected || !offer) throw new Error('Connect your payer wallet first.');
    status.textContent = 'Checking marks and exact-size routes…';
    const proposal = await api<Proposal & { candidates: Evaluation['candidates'] }>(`/offers/${offerId}/proposals`, {
      cashCap: String(values.get('cashCap')).trim(), tokenCap: String(values.get('tokenCap')).trim(), payer: connected.account.address,
    });
    tested = { id: proposal.id, candidates: proposal.candidates };
    offer = { ...offer, proposal };
  });
});

async function check() {
  if (!offer?.invoice) return;
  const signature = offer.invoice.signature ?? sessionSignature;
  if (!signature) return;
  const result = await api<SignedCheck>(`/invoices/${offer.invoice.id}/verify`, { signature });
  offer = { ...offer, invoice: result.invoice };
  if (result.result === 'needs_review') throw new Error(`Receipt needs review: ${result.reason?.replaceAll('_', ' ')}.`);
  if (result.result === 'paid') { sessionSignature = null; sessionStorage.removeItem(storageKey); }
}

pay.addEventListener('click', () => run(async () => {
  const invoice = offer?.invoice;
  if (!invoice || !connected || connected.account.address !== invoice.payer) throw new Error('Connect the approved payer wallet.');
  const issued = await api<{ transaction: string; network: string }>(`/invoices/${invoice.id}/transaction`, { payer: invoice.payer });
  if (issued.network !== chain) throw new Error('Refusing a transaction outside Solana devnet.');
  const input = { account: connected.account, chain, transaction: Uint8Array.from(atob(issued.transaction), (byte) => byte.charCodeAt(0)) };
  const features = walletFeatures(connected.wallet);
  const signer = features['solana:signTransaction'];
  const sender = features['solana:signAndSendTransaction'];
  if (signer?.supportedTransactionVersions.includes('legacy')) {
    const [signed] = await signer.signTransaction(input);
    if (!signed) throw new Error('The wallet did not sign. No payment is recorded.');
    const result = await api<{ invoice: Invoice; broadcastAcknowledged: boolean }>(`/invoices/${invoice.id}/submit`, {
      signedTransaction: btoa(String.fromCharCode(...signed.signedTransaction)),
    });
    if (offer) offer = { ...offer, invoice: result.invoice };
  } else if (sender?.supportedTransactionVersions.includes('legacy')) {
    const [sent] = await sender.signAndSendTransaction(input);
    if (!sent) throw new Error('The wallet did not return a signature. Check the wallet before retrying.');
    sessionSignature = bs58.encode(sent.signature);
    sessionStorage.setItem(storageKey, sessionSignature);
  } else throw new Error('This wallet cannot sign the approved legacy transaction.');
  await check();
}));

verify.addEventListener('click', () => run(check));
retry.addEventListener('click', () => run(async () => {
  if (!offer?.invoice) return;
  const response = await fetch(`/invoices/${offer.invoice.id}/retry`, { method: 'POST', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('The previous blockhash may have expired. Check the receipt before making a new offer.');
  await check();
}));
get('refresh').addEventListener('click', () => run(refresh));
run(refresh);
