import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import { readConfig } from '../../src/config.js';
import type { Config } from '../../src/config.js';
import { fixtureConfig } from './run.js';

export function testPersistence(name: string, run: (config: Config) => Promise<void>) {
  test(`${name} (SQLite)`, { timeout: 20_000 }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'kaptic-test-'));
    try { await run(fixtureConfig(join(directory, 'state.sqlite'))); }
    finally { await rm(directory, { recursive: true, force: true }); }
  });

  const testUrl = process.env.KAPTIC_TEST_DATABASE_URL;
  test(`${name} (PostgreSQL)`, { skip: !testUrl && 'Set KAPTIC_TEST_DATABASE_URL', timeout: 30_000 }, async () => {
    const connectionString = readConfig({ DATABASE_URL: testUrl }).databaseUrl!;
    const client = new pg.Client({ connectionString, enableChannelBinding: true, connectionTimeoutMillis: 12_000 });
    const schema = `kaptic_test_${randomUUID().replaceAll('-', '')}`;
    try {
      await client.connect();
      await client.query(`CREATE SCHEMA ${schema}`);
      const url = new URL(connectionString);
      url.searchParams.set('options', `-c search_path=${schema}`);
      try { await run({ ...fixtureConfig(), databaseUrl: url.href }); }
      finally { await client.query(`DROP SCHEMA ${schema} CASCADE`); }
    } finally { await client.end(); }
  });
}
