import type { OfferTerms } from '../domain/offer.js';
import type { Invoice, InvoiceState, InvoiceTerms, Receipt } from '../domain/payment.js';
import type { IssuedTransaction } from '../domain/settlement.js';
import type { Evaluation } from '../services/evaluate.js';
import type { SqlDatabase, SqlSession } from './database.js';

export type OfferRecord = { id: string; terms: OfferTerms; approvalHash: Uint8Array; createdAt: number };
export type ProposalRecord = { id: string; offerId: string; payer: string; evaluation: Evaluation; createdAt: number };
type InvoiceRow = { terms: string; state: InvoiceState; signature: string | null; receipt: string | null; review_reason: string | null };
type OfferRow = { id: string; terms: string; approval_hash: Uint8Array; created_at: string | number };
type ProposalRow = { id: string; offer_id: string; payer: string; evaluation: string; created_at: string | number };

function decodeInvoice(row: InvoiceRow | undefined): Invoice | null {
  return row ? {
    ...JSON.parse(row.terms) as InvoiceTerms, state: row.state, signature: row.signature,
    receipt: row.receipt ? JSON.parse(row.receipt) as Receipt : null, reviewReason: row.review_reason,
  } : null;
}

function decodeProposal(row: ProposalRow | undefined): ProposalRecord | null {
  return row ? { id: row.id, offerId: row.offer_id, payer: row.payer,
    evaluation: JSON.parse(row.evaluation) as Evaluation, createdAt: Number(row.created_at) } : null;
}

export class StoreSession {
  constructor(private readonly sql: SqlSession, private readonly proposalOrder: SqlDatabase['proposalOrder']) {}

  async insertOffer(offer: OfferRecord) {
    await this.sql.query('INSERT INTO offers (id, terms, approval_hash, created_at) VALUES ($1, $2, $3, $4)',
      offer.id, JSON.stringify(offer.terms), offer.approvalHash, offer.createdAt);
  }

  async offer(id: string): Promise<OfferRecord | null> {
    const [row] = await this.sql.query<OfferRow>('SELECT * FROM offers WHERE id = $1', id);
    return row ? { id: row.id, terms: JSON.parse(row.terms) as OfferTerms,
      approvalHash: row.approval_hash, createdAt: Number(row.created_at) } : null;
  }

  async insertProposal(proposal: ProposalRecord): Promise<boolean> {
    const inserted = await this.sql.query(`
      INSERT INTO proposals (id, offer_id, payer, evaluation, created_at) SELECT $1, $2, $3, $4, $5
      WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE offer_id = $2) RETURNING id
    `, proposal.id, proposal.offerId, proposal.payer, JSON.stringify(proposal.evaluation), proposal.createdAt);
    return inserted.length === 1;
  }

  async proposal(id: string): Promise<ProposalRecord | null> {
    const [row] = await this.sql.query<ProposalRow>('SELECT * FROM proposals WHERE id = $1', id);
    return decodeProposal(row);
  }

  async latestProposal(offerId: string): Promise<ProposalRecord | null> {
    const [row] = await this.sql.query<ProposalRow>(
      `SELECT * FROM proposals WHERE offer_id = $1 ORDER BY created_at DESC, ${this.proposalOrder} DESC LIMIT 1`, offerId);
    return decodeProposal(row);
  }

  async invoice(id: string): Promise<Invoice | null> {
    const [row] = await this.sql.query<InvoiceRow>('SELECT * FROM invoices WHERE id = $1', id);
    return decodeInvoice(row);
  }

  async offerInvoice(offerId: string): Promise<Invoice | null> {
    const [row] = await this.sql.query<InvoiceRow>('SELECT * FROM invoices WHERE offer_id = $1', offerId);
    return decodeInvoice(row);
  }

  async insertInvoice(terms: InvoiceTerms): Promise<Invoice> {
    const [row] = await this.sql.query<InvoiceRow>(`
      INSERT INTO invoices (id, offer_id, proposal_id, reference, terms, state)
      VALUES ($1, $2, $3, $4, $5, 'ready') RETURNING *
    `, terms.id, terms.offerId, terms.proposalId, terms.reference, JSON.stringify(terms));
    return decodeInvoice(row)!;
  }

  async issued(id: string): Promise<IssuedTransaction | null> {
    const [row] = await this.sql.query<{ transaction_b64: string; last_valid_height: string | number }>(
      'SELECT transaction_b64, last_valid_height FROM issued_transactions WHERE invoice_id = $1', id);
    return row ? { transaction: row.transaction_b64, lastValidBlockHeight: Number(row.last_valid_height) } : null;
  }

  async saveIssued(id: string, issued: IssuedTransaction) {
    await this.sql.query(`
      INSERT INTO issued_transactions (invoice_id, transaction_b64, last_valid_height) VALUES ($1, $2, $3)
      ON CONFLICT (invoice_id) DO UPDATE SET transaction_b64 = excluded.transaction_b64, last_valid_height = excluded.last_valid_height
    `, id, issued.transaction, issued.lastValidBlockHeight);
  }

  async signatureInvoice(signature: string): Promise<string | null> {
    const [row] = await this.sql.query<{ id: string }>('SELECT id FROM invoices WHERE signature = $1', signature);
    return row?.id ?? null;
  }

  async markPending(id: string, signature: string, signed: string) {
    const changed = await this.sql.query("UPDATE invoices SET state = 'pending', signature = $1 WHERE id = $2 AND state = 'ready' RETURNING id", signature, id);
    if (changed.length === 1) await this.sql.query('INSERT INTO pending_transactions VALUES ($1, $2)', id, signed);
  }

  async signed(id: string): Promise<string | null> {
    const [row] = await this.sql.query<{ signed_b64: string }>('SELECT signed_b64 FROM pending_transactions WHERE invoice_id = $1', id);
    return row?.signed_b64 ?? null;
  }

  async flagReview(id: string, reason: string) {
    await this.sql.query("UPDATE invoices SET state = CASE WHEN state = 'paid' THEN state ELSE 'needs_review' END, review_reason = $1 WHERE id = $2", reason, id);
    await this.sql.query('DELETE FROM pending_transactions WHERE invoice_id = $1', id);
  }

  async credit(id: string, receipt: Receipt) {
    await this.sql.query("UPDATE invoices SET state = 'paid', signature = $1, receipt = $2, review_reason = NULL WHERE id = $3 AND state <> 'paid'",
      receipt.signature, JSON.stringify(receipt), id);
    await this.sql.query('DELETE FROM pending_transactions WHERE invoice_id = $1', id);
  }
}

export class Store extends StoreSession {
  constructor(private readonly database: SqlDatabase) { super(database, database.proposalOrder); }

  ready() { return this.database.ready(); }
  close() { return this.database.close(); }

  atomic<Result>(write: (session: StoreSession) => Promise<Result>): Promise<Result> {
    return this.database.atomic((sql) => write(new StoreSession(sql, this.database.proposalOrder)));
  }
}
