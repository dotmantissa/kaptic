import { TOKEN_PROGRAM_ID, unpackAccount } from '@solana/spl-token';
import { Transaction } from '@solana/web3.js';
import type { InvoiceTerms } from '../domain/payment.js';
import { paymentInstructions, verifyEvidence } from '../domain/settlement.js';
import { HttpError } from '../http/error.js';
import { ProviderError } from './provider.js';
import type { PinnedRpc } from './solana.js';

async function onDevnet<Result>(operation: Promise<Result>): Promise<Result> {
  try { return await operation; } catch { throw new ProviderError('rpc_unavailable', 'The devnet RPC could not complete this check.'); }
}

export class DevnetSettlement {
  constructor(private readonly rpc: Pick<PinnedRpc, 'ready'>) {}

  async height() {
    return onDevnet((await this.rpc.ready()).getBlockHeight('confirmed'));
  }

  async build(invoice: InvoiceTerms) {
    const rpc = await this.rpc.ready();
    const { payer, recipient, legs, instructions } = paymentInstructions(invoice);
    const addresses = legs.flatMap(({ source, destination }) => [source, destination]);
    const accounts = await onDevnet(rpc.getMultipleAccountsInfo(addresses, 'confirmed'));
    const missing = () => new HttpError(422, 'token_accounts_required', 'Both wallets need initialized, unfrozen associated accounts for the approved test mints.');
    for (const [index, leg] of legs.entries()) {
      let source;
      let destination;
      try {
        source = unpackAccount(leg.source, accounts[index * 2] ?? null, TOKEN_PROGRAM_ID);
        destination = unpackAccount(leg.destination, accounts[index * 2 + 1] ?? null, TOKEN_PROGRAM_ID);
      } catch { throw missing(); }
      if (!source.owner.equals(payer) || !destination.owner.equals(recipient) ||
        [source, destination].some((account) => account.isFrozen || !account.isInitialized || account.mint.toBase58() !== leg.mint)) throw missing();
      if (source.amount < leg.amount) throw new HttpError(422, 'insufficient_test_tokens', 'The payer lacks the approved devnet token amounts.');
    }
    const { blockhash, lastValidBlockHeight } = await onDevnet(rpc.getLatestBlockhash('confirmed'));
    const transaction = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(...instructions);
    return { transaction: transaction.serialize({ requireAllSignatures: false }).toString('base64'), lastValidBlockHeight };
  }

  async broadcast(signedTransaction: string) {
    const rpc = await this.rpc.ready();
    await rpc.sendRawTransaction(Buffer.from(signedTransaction, 'base64'), { preflightCommitment: 'confirmed', maxRetries: 2 });
  }

  async verify(invoice: InvoiceTerms, signature: string) {
    const rpc = await this.rpc.ready();
    const found = await onDevnet(rpc.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }));
    return verifyEvidence(invoice, signature, found);
  }
}
