import type { FastifyInstance } from 'fastify';
import type { DevnetSettlement } from '../adapters/devnet.js';
import type { Store } from '../adapters/store.js';
import { validSignature, walletSignature } from '../domain/settlement.js';
import { HttpError } from './error.js';
import { fields, idParam } from './input.js';

export type Settlement = Pick<DevnetSettlement, 'build' | 'height' | 'broadcast' | 'verify'>;

const limit = { config: { rateLimit: { max: 24, timeWindow: '1 minute' } } };
const conflict = () => new HttpError(409, 'invoice_not_ready', 'This devnet invoice is not ready to sign. Refresh its status.');

export function registerSettlement(app: FastifyInstance, store: Store, chain: Settlement, now: () => number) {
  const invoice = async (id: string, session: Pick<Store, 'invoice'> = store) => {
    const result = await session.invoice(id);
    if (!result) throw new HttpError(404, 'not_found', 'This invoice was not found.');
    return result;
  };

  app.post('/invoices/:id/transaction', limit, async (request) => {
    const terms = await invoice(idParam(request.params));
    const { payer } = fields(request.body, ['payer']);
    if (payer !== terms.payer) throw new HttpError(403, 'wrong_wallet', 'Connect the exact payer wallet approved for this invoice.');
    if (terms.state !== 'ready' || now() >= terms.expiresAt) throw conflict();
    const previous = await store.issued(terms.id);
    const candidate = previous && await chain.height() <= previous.lastValidBlockHeight ? previous : await chain.build(terms);
    return store.atomic(async (session) => {
      if ((await invoice(terms.id, session)).state !== 'ready' || now() >= terms.expiresAt) throw conflict();
      const current = await session.issued(terms.id);
      if (current && current.transaction !== previous?.transaction) return { ...current, network: terms.network };
      await session.saveIssued(terms.id, candidate);
      return { ...candidate, network: terms.network };
    });
  });

  app.post('/invoices/:id/submit', limit, async (request, reply) => {
    const terms = await invoice(idParam(request.params));
    const { signedTransaction } = fields(request.body, ['signedTransaction']);
    const issued = await store.issued(terms.id);
    const signature = issued && walletSignature(issued.transaction, signedTransaction);
    if (!signature) throw new HttpError(422, 'wrong_signed_transaction', 'The wallet must sign the exact transaction issued for this invoice.');
    if (terms.state === 'paid' && terms.signature === signature) return { invoice: terms, broadcastAcknowledged: true };
    if (now() >= terms.expiresAt || (terms.state !== 'ready' && !(terms.state === 'pending' && terms.signature === signature))) throw conflict();
    if (await chain.height() > issued.lastValidBlockHeight) {
      throw new HttpError(409, 'blockhash_expired', 'The wallet returned an expired transaction. Refresh the invoice before signing again.');
    }
    await store.atomic(async (session) => {
      const current = await invoice(terms.id, session);
      const existing = await session.signatureInvoice(signature);
      if ((existing && existing !== terms.id) || (await session.issued(terms.id))?.transaction !== issued.transaction || now() >= terms.expiresAt ||
        (current.state !== 'ready' && !(current.state === 'pending' && current.signature === signature))) throw conflict();
      await session.markPending(terms.id, signature, signedTransaction);
    });
    const broadcastAcknowledged = await chain.broadcast(signedTransaction).then(() => true, () => false);
    return reply.code(202).send({ invoice: await invoice(terms.id), broadcastAcknowledged });
  });

  app.post('/invoices/:id/retry', limit, async (request, reply) => {
    const terms = await invoice(idParam(request.params));
    const signed = await store.signed(terms.id);
    const issued = await store.issued(terms.id);
    if (terms.state !== 'pending' || !signed || !issued || now() >= terms.expiresAt ||
      await chain.height() > issued.lastValidBlockHeight || (await invoice(terms.id)).state !== 'pending') throw conflict();
    const broadcastAcknowledged = await chain.broadcast(signed).then(() => true, () => false);
    return reply.code(202).send({ invoice: await invoice(terms.id), broadcastAcknowledged });
  });

  app.post('/invoices/:id/verify', limit, async (request) => {
    const terms = await invoice(idParam(request.params));
    const { signature } = fields(request.body, ['signature']);
    if (!validSignature(signature)) throw new HttpError(400, 'invalid_signature', 'Enter a Solana transaction signature.');
    if (terms.state === 'paid' && terms.signature === signature) return { invoice: terms, result: 'paid', reason: null };
    const verdict = await chain.verify(terms, signature);
    return store.atomic(async (session) => {
      const current = await invoice(terms.id, session);
      if (current.state === 'paid' && current.signature === signature) return { invoice: current, result: 'paid', reason: null };
      if (verdict.state === 'pending') {
        if (current.signature === signature && now() >= terms.expiresAt) {
          await session.flagReview(terms.id, 'unconfirmed_after_deadline');
          return { invoice: await invoice(terms.id, session), result: 'needs_review', reason: 'unconfirmed_after_deadline' };
        }
        return { invoice: current, result: 'pending', reason: null };
      }
      if (verdict.state === 'needs_review') {
        if (current.signature === signature) await session.flagReview(terms.id, verdict.reason);
        return { invoice: await invoice(terms.id, session), result: verdict.state, reason: verdict.reason };
      }
      const creditedInvoice = await session.signatureInvoice(signature);
      if ((creditedInvoice && creditedInvoice !== terms.id) || (current.signature && current.signature !== signature)) {
        await session.flagReview(terms.id, 'additional_or_reused_signature');
        return { invoice: await invoice(terms.id, session), result: 'needs_review', reason: 'additional_or_reused_signature' };
      }
      await session.credit(terms.id, verdict.receipt);
      return { invoice: await invoice(terms.id, session), result: 'paid', reason: null };
    });
  });
}
