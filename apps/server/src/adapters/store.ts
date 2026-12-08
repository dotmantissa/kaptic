import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { OfferTerms } from '../domain/offer.js';
import type { Invoice, InvoiceState, InvoiceTerms, Receipt } from '../domain/payment.js';
import type { IssuedTransaction } from '../domain/settlement.js';
import type { Evaluation } from '../services/evaluate.js';

export type OfferRecord = { id: string; terms: OfferTerms; approvalHash: Uint8Array; createdAt: number };
export type ProposalRecord = { id: string; offerId: string; payer: string; evaluation: Evaluation; createdAt: number };
type InvoiceRow = { terms: string; state: InvoiceState; signature: string | null; receipt: string | null; review_reason: string | null };

function decodeInvoice(row: InvoiceRow | undefined): Invoice | null {
  return row ? {
    ...JSON.parse(row.terms) as InvoiceTerms, state: row.state, signature: row.signature,
    receipt: row.receipt ? JSON.parse(row.receipt) as Receipt : null, reviewReason: row.review_reason,
  } : null;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS offers (
        id TEXT PRIMARY KEY, terms TEXT NOT NULL, approval_hash BLOB NOT NULL, created_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS proposals (
        id TEXT PRIMARY KEY, offer_id TEXT NOT NULL REFERENCES offers(id), payer TEXT NOT NULL,
        evaluation TEXT NOT NULL, created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS proposals_offer_idx ON proposals (offer_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY, offer_id TEXT NOT NULL UNIQUE REFERENCES offers(id),
        proposal_id TEXT NOT NULL UNIQUE REFERENCES proposals(id), reference TEXT NOT NULL UNIQUE,
        terms TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('ready', 'pending', 'paid', 'expired', 'needs_review')),
        signature TEXT UNIQUE, receipt TEXT, review_reason TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS issued_transactions (
        invoice_id TEXT PRIMARY KEY REFERENCES invoices(id), transaction_b64 TEXT NOT NULL, last_valid_height INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS pending_transactions (
        invoice_id TEXT PRIMARY KEY REFERENCES invoices(id), signed_b64 TEXT NOT NULL
      ) STRICT;
    `);
  }

  close() { this.db.close(); }

  atomic<Result>(write: () => Result): Result {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  insertOffer(offer: OfferRecord) {
    this.db.prepare('INSERT INTO offers VALUES (?, ?, ?, ?)')
      .run(offer.id, JSON.stringify(offer.terms), offer.approvalHash, offer.createdAt);
  }

  offer(id: string): OfferRecord | null {
    const row = this.db.prepare('SELECT * FROM offers WHERE id = ?').get(id) as
      { id: string; terms: string; approval_hash: Uint8Array; created_at: number } | undefined;
    return row ? { id: row.id, terms: JSON.parse(row.terms) as OfferTerms, approvalHash: row.approval_hash, createdAt: row.created_at } : null;
  }

  insertProposal(proposal: ProposalRecord): boolean {
    const { changes } = this.db.prepare(`
      INSERT INTO proposals SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE offer_id = ?)
    `).run(proposal.id, proposal.offerId, proposal.payer, JSON.stringify(proposal.evaluation), proposal.createdAt, proposal.offerId);
    return changes === 1;
  }

  proposal(id: string): ProposalRecord | null {
    const row = this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as
      { id: string; offer_id: string; payer: string; evaluation: string; created_at: number } | undefined;
    return row ? { id: row.id, offerId: row.offer_id, payer: row.payer, evaluation: JSON.parse(row.evaluation) as Evaluation, createdAt: row.created_at } : null;
  }

  latestProposal(offerId: string): ProposalRecord | null {
    const row = this.db.prepare('SELECT id FROM proposals WHERE offer_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(offerId) as { id: string } | undefined;
    return row ? this.proposal(row.id) : null;
  }

  invoice(id: string): Invoice | null {
    return decodeInvoice(this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as InvoiceRow | undefined);
  }

  offerInvoice(offerId: string): Invoice | null {
    return decodeInvoice(this.db.prepare('SELECT * FROM invoices WHERE offer_id = ?').get(offerId) as InvoiceRow | undefined);
  }

  insertInvoice(terms: InvoiceTerms): Invoice {
    this.db.prepare(`INSERT INTO invoices (id, offer_id, proposal_id, reference, terms, state) VALUES (?, ?, ?, ?, ?, 'ready')`)
      .run(terms.id, terms.offerId, terms.proposalId, terms.reference, JSON.stringify(terms));
    return this.invoice(terms.id)!;
  }

  issued(id: string): IssuedTransaction | null {
    const row = this.db.prepare('SELECT transaction_b64, last_valid_height FROM issued_transactions WHERE invoice_id = ?').get(id) as
      { transaction_b64: string; last_valid_height: number } | undefined;
    return row ? { transaction: row.transaction_b64, lastValidBlockHeight: row.last_valid_height } : null;
  }

  saveIssued(id: string, issued: IssuedTransaction) {
    this.db.prepare('INSERT OR REPLACE INTO issued_transactions VALUES (?, ?, ?)')
      .run(id, issued.transaction, issued.lastValidBlockHeight);
  }

  signatureInvoice(signature: string): string | null {
    const row = this.db.prepare('SELECT id FROM invoices WHERE signature = ?').get(signature) as { id: string } | undefined;
    return row?.id ?? null;
  }

  markPending(id: string, signature: string, signed: string) {
    const result = this.db.prepare(`UPDATE invoices SET state = 'pending', signature = ? WHERE id = ? AND state = 'ready'`).run(signature, id);
    if (result.changes === 1) this.db.prepare('INSERT INTO pending_transactions VALUES (?, ?)').run(id, signed);
  }

  signed(id: string): string | null {
    const row = this.db.prepare('SELECT signed_b64 FROM pending_transactions WHERE invoice_id = ?').get(id) as { signed_b64: string } | undefined;
    return row?.signed_b64 ?? null;
  }

  flagReview(id: string, reason: string) {
    this.db.prepare(`UPDATE invoices SET state = CASE WHEN state = 'paid' THEN state ELSE 'needs_review' END, review_reason = ? WHERE id = ?`)
      .run(reason, id);
    this.db.prepare('DELETE FROM pending_transactions WHERE invoice_id = ?').run(id);
  }

  credit(id: string, receipt: Receipt) {
    this.db.prepare(`UPDATE invoices SET state = 'paid', signature = ?, receipt = ?, review_reason = NULL WHERE id = ? AND state <> 'paid'`)
      .run(receipt.signature, JSON.stringify(receipt), id);
    this.db.prepare('DELETE FROM pending_transactions WHERE invoice_id = ?').run(id);
  }
}
