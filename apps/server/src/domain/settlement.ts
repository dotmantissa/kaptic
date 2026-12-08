import { createTransferCheckedInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey, Transaction, TransactionInstruction, TransactionMessage } from '@solana/web3.js';
import type { VersionedTransactionResponse } from '@solana/web3.js';
import bs58 from 'bs58';
import { rawAmount } from './amount.js';
import type { InvoiceTerms, Receipt } from './payment.js';

const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export type IssuedTransaction = { transaction: string; lastValidBlockHeight: number };
export type Verdict = { state: 'pending' } | { state: 'needs_review'; reason: string } | { state: 'paid'; receipt: Receipt };

export function paymentInstructions(invoice: InvoiceTerms) {
  const payer = new PublicKey(invoice.payer);
  const recipient = new PublicKey(invoice.recipient);
  const legs = invoice.legs.map((leg) => {
    const mint = new PublicKey(leg.mint);
    const source = getAssociatedTokenAddressSync(mint, payer);
    const destination = getAssociatedTokenAddressSync(mint, recipient);
    const amount = rawAmount(leg.amountRaw);
    return { ...leg, source, destination, amount,
      instruction: createTransferCheckedInstruction(source, mint, destination, payer, amount, leg.decimals) };
  });
  const instructions = [...legs.map((leg) => leg.instruction), new TransactionInstruction({
    programId: MEMO_PROGRAM, keys: [], data: Buffer.from(invoice.reference, 'utf8'),
  })];
  return { payer, recipient, legs, instructions };
}

export function walletSignature(unsigned: string, signed: string): string | null {
  try {
    const bytes = Buffer.from(signed, 'base64');
    if (bytes.length > 1232 || bytes.toString('base64') !== signed) return null;
    const expected = Transaction.from(Buffer.from(unsigned, 'base64'));
    const actual = Transaction.from(bytes);
    if (!expected.serializeMessage().equals(actual.serializeMessage()) || !actual.signature || !actual.verifySignatures()) return null;
    return bs58.encode(actual.signature);
  } catch { return null; }
}

export function validSignature(signature: string): boolean {
  try { return signature.length <= 88 && bs58.decode(signature).length === 64; } catch { return false; }
}

export function verifyEvidence(invoice: InvoiceTerms, signature: string, found: VersionedTransactionResponse | null): Verdict {
  const reject = (reason: string): Verdict => ({ state: 'needs_review', reason });
  if (!found) return { state: 'pending' };
  const { meta, blockTime, slot, transaction } = found;
  if (!meta || meta.err !== null) return reject('transaction_failed');
  if (!blockTime || blockTime * 1000 < Math.floor(invoice.issuedAt / 1000) * 1000 || blockTime * 1000 >= invoice.expiresAt) {
    return reject('outside_payment_window');
  }
  const { message, signatures } = transaction;
  const expected = paymentInstructions(invoice);
  if (message.version !== 'legacy' || signatures.length !== 1 || signatures[0] !== signature ||
    !message.isAccountSigner(0) || !message.staticAccountKeys[0]?.equals(expected.payer)) return reject('wrong_payer_or_message');
  let actual: TransactionMessage;
  try { actual = TransactionMessage.decompile(message); } catch { return reject('wrong_payer_or_message'); }
  if (actual.instructions.length !== expected.instructions.length || meta.innerInstructions?.some((group) => group.instructions.length)) {
    return reject('wrong_instruction_count');
  }
  for (const [index, instruction] of expected.instructions.entries()) {
    const observed = actual.instructions[index];
    if (!observed || !observed.programId.equals(instruction.programId) || !observed.data.equals(instruction.data) ||
      observed.keys.length !== instruction.keys.length || instruction.keys.some((key, keyIndex) => {
        const other = observed.keys[keyIndex];
        return !other || !key.pubkey.equals(other.pubkey) || key.isSigner !== other.isSigner ||
          (key.isWritable && !other.isWritable);
      })) return reject(index === expected.legs.length ? 'wrong_invoice_reference' : 'wrong_transfer');
  }
  for (const leg of expected.legs) {
    const index = message.staticAccountKeys.findIndex((key) => key.equals(leg.destination));
    if (index < 0) return reject('missing_payee_account');
    const before = meta.preTokenBalances?.find((balance) => balance.accountIndex === index);
    const after = meta.postTokenBalances?.find((balance) => balance.accountIndex === index);
    if (!before || !after || [before, after].some((balance) => balance.mint !== leg.mint ||
      balance.owner !== invoice.recipient || balance.programId !== TOKEN_PROGRAM_ID.toBase58() ||
      balance.uiTokenAmount.decimals !== leg.decimals)) return reject('wrong_payee_balance_metadata');
    try {
      if (rawAmount(after.uiTokenAmount.amount) - rawAmount(before.uiTokenAmount.amount) !== leg.amount) {
        return reject('wrong_payee_balance_delta');
      }
    } catch { return reject('wrong_payee_balance_delta'); }
  }
  return { state: 'paid', receipt: { signature, network: 'solana:devnet', commitment: 'confirmed', slot, blockTime: blockTime * 1000 } };
}
