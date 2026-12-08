import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

type Value = string | number | Uint8Array;
const kapticLock = 0x4b415054;

export interface SqlSession {
  query<Row = Record<string, unknown>>(sql: string, ...values: Value[]): Promise<Row[]>;
}

export interface SqlDatabase extends SqlSession {
  proposalOrder: 'rowid' | 'position';
  ready(): Promise<void>;
  atomic<Result>(write: (session: SqlSession) => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
}

function schema(postgres: boolean) {
  const integer = postgres ? 'BIGINT' : 'INTEGER';
  const bytes = postgres ? 'BYTEA' : 'BLOB';
  const strict = postgres ? '' : ' STRICT';
  const position = postgres ? ', position BIGINT GENERATED ALWAYS AS IDENTITY' : '';
  return `
    CREATE TABLE IF NOT EXISTS offers (
      id TEXT PRIMARY KEY, terms TEXT NOT NULL, approval_hash ${bytes} NOT NULL, created_at ${integer} NOT NULL
    )${strict};
    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY, offer_id TEXT NOT NULL REFERENCES offers(id), payer TEXT NOT NULL,
      evaluation TEXT NOT NULL, created_at ${integer} NOT NULL${position}
    )${strict};
    CREATE INDEX IF NOT EXISTS proposals_offer_idx ON proposals (offer_id, created_at DESC${postgres ? ', position DESC' : ''});
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY, offer_id TEXT NOT NULL UNIQUE REFERENCES offers(id),
      proposal_id TEXT NOT NULL UNIQUE REFERENCES proposals(id), reference TEXT NOT NULL UNIQUE,
      terms TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('ready', 'pending', 'paid', 'expired', 'needs_review')),
      signature TEXT UNIQUE, receipt TEXT, review_reason TEXT
    )${strict};
    CREATE TABLE IF NOT EXISTS issued_transactions (
      invoice_id TEXT PRIMARY KEY REFERENCES invoices(id), transaction_b64 TEXT NOT NULL, last_valid_height ${integer} NOT NULL
    )${strict};
    CREATE TABLE IF NOT EXISTS pending_transactions (
      invoice_id TEXT PRIMARY KEY REFERENCES invoices(id), signed_b64 TEXT NOT NULL
    )${strict};
  `;
}

export function openSqlite(path: string): SqlDatabase {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(path);
  database.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  database.exec(schema(false));
  const session: SqlSession = {
    async query<Row>(sql: string, ...values: Value[]) {
      const statement = database.prepare(sql);
      const parameters = Object.fromEntries(values.map((value, index) => [`$${index + 1}`, value]));
      return (values.length ? statement.all(parameters) : statement.all()) as Row[];
    },
  };
  let queue = Promise.resolve();
  function serialize<Result>(work: () => Promise<Result>): Promise<Result> {
    const result = queue.then(work);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }
  return {
    proposalOrder: 'rowid',
    async ready() {},
    query: (sql, ...values) => serialize(() => session.query(sql, ...values)),
    atomic: (write) => serialize(async () => {
      database.exec('BEGIN IMMEDIATE');
      try {
        const result = await write(session);
        database.exec('COMMIT');
        return result;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }),
    close: () => serialize(async () => database.close()),
  };
}

function postgresSession(connection: pg.Pool | pg.PoolClient): SqlSession {
  return {
    async query<Row>(sql: string, ...values: Value[]) {
      const result = await connection.query(sql, values.map((value) => value instanceof Uint8Array ? Buffer.from(value) : value));
      return (result.rows ?? []) as Row[];
    },
  };
}

export function openPostgres(connectionString: string): SqlDatabase {
  const pool = new pg.Pool({
    connectionString, max: 4, idleTimeoutMillis: 5_000, connectionTimeoutMillis: 12_000,
    query_timeout: 15_000, enableChannelBinding: true,
  });
  pool.on('error', () => console.warn('An idle Kaptic PostgreSQL connection closed unexpectedly.'));
  async function atomic<Result>(write: (session: SqlSession) => Promise<Result>): Promise<Result> {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await client.query("SET LOCAL statement_timeout = '10s'; SET LOCAL idle_in_transaction_session_timeout = '15s';");
      await client.query('SELECT pg_advisory_xact_lock($1::integer, 1)', [kapticLock]);
      const result = await write(postgresSession(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
      throw error;
    } finally {
      client.release(discard);
    }
  }
  let initialized: Promise<void> | undefined;
  return {
    ...postgresSession(pool),
    proposalOrder: 'position',
    ready: () => initialized ??= atomic(async (session) => { await session.query(schema(true)); }),
    atomic,
    close: () => pool.end(),
  };
}
