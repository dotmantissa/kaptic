import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { Keypair, Transaction } from '@solana/web3.js';
import type { VersionedTransactionResponse } from '@solana/web3.js';
import bs58 from 'bs58';
import type { Invoice } from '../src/domain/payment.js';
import { paymentInstructions, verifyEvidence } from '../src/domain/settlement.js';
import { createApp } from '../src/http/app.js';
import { fixtureCaps, fixtureConfig, fixtureDeps, fixtureOffer, fixturePayer, fixtureTime } from './fixtures/run.js';

function fixtureTransaction(invoice: Invoice) {
  const { payer, legs, instructions } = paymentInstructions(invoice);
  const transaction = new Transaction({ feePayer: payer, blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 150 });
  transaction.add(...instructions);
  const unsigned = transaction.serialize({ requireAllSignatures: false }).toString('base64');
  transaction.sign(fixturePayer);
  const message = transaction.compileMessage();
  const signature = bs58.encode(transaction.signature!);
  const balances = (after: boolean) => legs.map((leg) => ({
    accountIndex: message.staticAccountKeys.findIndex((key) => key.equals(leg.destination)),
    mint: leg.mint, owner: invoice.recipient, programId: TOKEN_PROGRAM_ID.toBase58(),
    uiTokenAmount: { amount: after ? (leg.amount + 1n).toString() : '1', decimals: leg.decimals, uiAmount: null },
  }));
  const found: VersionedTransactionResponse = {
    version: 'legacy', slot: 123, blockTime: fixtureTime / 1000 + 1,
    transaction: { message, signatures: [signature] },
    meta: { err: null, fee: 5000, preBalances: [], postBalances: [], preTokenBalances: balances(false), postTokenBalances: balances(true) },
  };
  return { unsigned, signed: transaction.serialize().toString('base64'), signature, found, transaction };
}

test('payment requires the issued wallet signature, persists pending, and credits one verified receipt', async (context) => {
  let evidence: VersionedTransactionResponse | null = null;
  let prepared: ReturnType<typeof fixtureTransaction> | undefined;
  let broadcasts = 0;
  const app = createApp(fixtureConfig(), { ...fixtureDeps(), settlement: {
    async height() { return 100; },
    async build(invoice) {
      prepared = fixtureTransaction(invoice as Invoice);
      return { transaction: prepared.unsigned, lastValidBlockHeight: 150 };
    },
    async broadcast(signed) {
      assert.equal(signed, prepared?.signed);
      if (++broadcasts === 1) throw new Error('Synthetic RPC timeout');
    },
    async verify(invoice, signature) { return verifyEvidence(invoice, signature, evidence); },
  } });
  context.after(() => app.close());
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
  const { offerId, approvalToken } = (await post('/offers', fixtureOffer)).json();
  const proposal = (await post(`/offers/${offerId}/proposals`, fixtureCaps)).json();
  const approved = await app.inject({ method: 'POST', url: `/proposals/${proposal.id}/approve`, headers: { authorization: `Bearer ${approvalToken}` } });
  const invoice: Invoice = approved.json();
  const path = `/invoices/${invoice.id}`;
  assert.equal((await post(`${path}/transaction`, { payer: fixtureOffer.recipient })).statusCode, 403);
  const otherSignature = bs58.encode(new Uint8Array(64).fill(9));
  assert.equal((await post(`${path}/verify`, { signature: otherSignature })).json().result, 'pending');
  assert.equal((await app.inject(path)).json().state, 'ready');
  const issued = await post(`${path}/transaction`, { payer: invoice.payer });
  assert.equal(issued.statusCode, 200, issued.body);
  assert.deepEqual((await post(`${path}/transaction`, { payer: invoice.payer })).json(), issued.json());
  const transfer = prepared!;
  assert.equal((await post(`${path}/submit`, { signedTransaction: transfer.unsigned })).statusCode, 422);
  const pending = await post(`${path}/submit`, { signedTransaction: transfer.signed });
  assert.equal(pending.statusCode, 202, pending.body);
  assert.equal(pending.json().broadcastAcknowledged, false);
  assert.equal((await app.inject(path)).json().state, 'pending');
  assert.equal((await post(`${path}/transaction`, { payer: invoice.payer })).statusCode, 409);
  assert.equal((await app.inject({ method: 'POST', url: `${path}/retry` })).json().broadcastAcknowledged, true);
  assert.equal((await post(`${path}/verify`, { signature: transfer.signature })).json().result, 'pending');
  evidence = transfer.found;
  const paid = (await post(`${path}/verify`, { signature: transfer.signature })).json();
  assert.equal(paid.invoice.state, 'paid');
  assert.equal(paid.invoice.receipt.slot, 123);
  assert.deepEqual((await post(`${path}/verify`, { signature: transfer.signature })).json(), paid);

  const assertRefused = (changed: VersionedTransactionResponse, reason: string) =>
    assert.deepEqual(verifyEvidence(invoice, transfer.signature, changed), { state: 'needs_review', reason });
  assertRefused({ ...transfer.found, blockTime: invoice.expiresAt / 1000 }, 'outside_payment_window');
  assertRefused({ ...transfer.found, meta: { ...transfer.found.meta!, err: 'AccountNotFound' } }, 'transaction_failed');
  assertRefused({ ...transfer.found, transaction: { ...transfer.found.transaction, signatures: [otherSignature] } }, 'wrong_payer_or_message');
  for (const modify of ['amount', 'mint', 'owner'] as const) {
    const balances = transfer.found.meta!.postTokenBalances!.map((balance) => modify === 'amount'
      ? { ...balance, uiTokenAmount: { ...balance.uiTokenAmount, amount: '0' } } : { ...balance, [modify]: fixtureOffer.mint });
    assertRefused({ ...transfer.found, meta: { ...transfer.found.meta!, postTokenBalances: balances } },
      modify === 'amount' ? 'wrong_payee_balance_delta' : 'wrong_payee_balance_metadata');
  }
  transfer.transaction.instructions.splice(1, 1);
  assertRefused({ ...transfer.found, transaction: { ...transfer.found.transaction, message: transfer.transaction.compileMessage() } }, 'wrong_instruction_count');
});
