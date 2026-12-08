import assert from 'node:assert/strict';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { Keypair, Transaction } from '@solana/web3.js';
import type { VersionedTransactionResponse } from '@solana/web3.js';
import bs58 from 'bs58';
import type { Invoice, InvoiceTerms } from '../src/domain/payment.js';
import { paymentInstructions, verifyEvidence } from '../src/domain/settlement.js';
import { createApp } from '../src/http/app.js';
import type { Settlement } from '../src/http/settlement.js';
import { testPersistence } from './fixtures/persistence.js';
import { fixtureCaps, fixtureDeps, fixtureOffer, fixturePayer, fixtureTime } from './fixtures/run.js';

function fixtureTransaction(invoice: InvoiceTerms) {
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

testPersistence('payment requires the issued wallet signature, persists pending, and credits one verified receipt', async (config) => {
  let evidence: VersionedTransactionResponse | null = null;
  let transfer: ReturnType<typeof fixtureTransaction> | undefined;
  const prepared = new Map<string, ReturnType<typeof fixtureTransaction>>();
  const preparedBoth = Promise.withResolvers<void>();
  let broadcasts = 0;
  const settlement: Settlement = {
    async height() { return 100; },
    async build(invoice) {
      const candidate = fixtureTransaction(invoice);
      prepared.set(candidate.unsigned, candidate);
      if (prepared.size === 2) preparedBoth.resolve();
      await preparedBoth.promise;
      return { transaction: candidate.unsigned, lastValidBlockHeight: 150 };
    },
    async broadcast(signed) {
      assert.equal(signed, transfer?.signed);
      if (++broadcasts === 1) throw new Error('Synthetic RPC timeout');
    },
    async verify(invoice, signature) { return verifyEvidence(invoice, signature, evidence); },
  };
  const deps = { ...fixtureDeps(), settlement };
  const app = createApp(config, deps);
  const peer = config.databaseUrl ? createApp(config, deps) : app;
  let restarted: ReturnType<typeof createApp> | undefined;
  const post = (server: typeof app, url: string, payload: object) => server.inject({ method: 'POST', url, payload });
  try {
    const { offerId, approvalToken } = (await post(app, '/offers', fixtureOffer)).json();
    const proposal = (await post(peer, `/offers/${offerId}/proposals`, fixtureCaps)).json();
    const approved = await app.inject({ method: 'POST', url: `/proposals/${proposal.id}/approve`, headers: { authorization: `Bearer ${approvalToken}` } });
    assert.equal(approved.statusCode, 200, approved.body);
    const invoice: Invoice = approved.json();
    const path = `/invoices/${invoice.id}`;
    assert.equal((await post(app, `${path}/transaction`, { payer: fixtureOffer.recipient })).statusCode, 403);
    const otherSignature = bs58.encode(new Uint8Array(64).fill(9));
    assert.equal((await post(peer, `${path}/verify`, { signature: otherSignature })).json().result, 'pending');
    assert.equal((await app.inject(path)).json().state, 'ready');
    const requestTransaction = (server: typeof app) => post(server, `${path}/transaction`, { payer: invoice.payer });
    const [issued, competing] = await Promise.all([requestTransaction(app), requestTransaction(peer)]);
    assert.equal(issued.statusCode, 200, issued.body);
    assert.deepEqual(competing.json(), issued.json());
    assert.deepEqual((await requestTransaction(peer)).json(), issued.json());
    const issuedTransfer = prepared.get(issued.json().transaction)!;
    transfer = issuedTransfer;
    assert.equal((await post(peer, `${path}/submit`, { signedTransaction: issuedTransfer.unsigned })).statusCode, 422);
    const pending = await post(app, `${path}/submit`, { signedTransaction: issuedTransfer.signed });
    assert.equal(pending.statusCode, 202, pending.body);
    assert.equal(pending.json().broadcastAcknowledged, false);
    await app.close();
    restarted = createApp(config, deps);
    assert.equal((await restarted.inject(path)).json().state, 'pending');
    assert.equal((await requestTransaction(restarted)).statusCode, 409);
    assert.equal((await restarted.inject({ method: 'POST', url: `${path}/retry` })).json().broadcastAcknowledged, true);
    const verify = (server: typeof app) => post(server, `${path}/verify`, { signature: issuedTransfer.signature });
    assert.equal((await verify(restarted)).json().result, 'pending');
    evidence = issuedTransfer.found;
    const [first, second] = await Promise.all([verify(restarted), verify(peer === app ? restarted : peer)]);
    const paid = first.json();
    assert.equal(paid.invoice.state, 'paid');
    assert.equal(paid.invoice.receipt.slot, 123);
    assert.deepEqual(second.json(), paid);
    assert.deepEqual((await verify(restarted)).json(), paid);

    const assertRefused = (changed: VersionedTransactionResponse, reason: string) =>
      assert.deepEqual(verifyEvidence(invoice, issuedTransfer.signature, changed), { state: 'needs_review', reason });
    assertRefused({ ...issuedTransfer.found, blockTime: invoice.expiresAt / 1000 }, 'outside_payment_window');
    assertRefused({ ...issuedTransfer.found, meta: { ...issuedTransfer.found.meta!, err: 'AccountNotFound' } }, 'transaction_failed');
    assertRefused({ ...issuedTransfer.found, transaction: { ...issuedTransfer.found.transaction, signatures: [otherSignature] } }, 'wrong_payer_or_message');
    for (const modify of ['amount', 'mint', 'owner'] as const) {
      const balances = issuedTransfer.found.meta!.postTokenBalances!.map((balance) => modify === 'amount'
        ? { ...balance, uiTokenAmount: { ...balance.uiTokenAmount, amount: '0' } } : { ...balance, [modify]: fixtureOffer.mint });
      assertRefused({ ...issuedTransfer.found, meta: { ...issuedTransfer.found.meta!, postTokenBalances: balances } },
        modify === 'amount' ? 'wrong_payee_balance_delta' : 'wrong_payee_balance_metadata');
    }
    issuedTransfer.transaction.instructions.splice(1, 1);
    assertRefused({ ...issuedTransfer.found, transaction: { ...issuedTransfer.found.transaction, message: issuedTransfer.transaction.compileMessage() } }, 'wrong_instruction_count');
  } finally {
    preparedBoth.resolve();
    await restarted?.close();
    if (peer !== app) await peer.close();
    await app.close();
  }
});
