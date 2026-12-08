import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/http/app.js';
import { fixtureCaps, fixtureConfig, fixtureDeps, fixtureOffer, fixtureTime } from './fixtures/run.js';

test('creator freezes exact terms once; reloads retain the same invoice', async (context) => {
  let now = fixtureTime;
  const directory = mkdtempSync(join(tmpdir(), 'kaptic-test-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = fixtureConfig(join(directory, 'state.sqlite'));
  const app = createApp(config, fixtureDeps(() => now));
  try {
    const creation = await app.inject({ method: 'POST', url: '/offers', payload: fixtureOffer });
    assert.equal(creation.statusCode, 201, creation.body);
    const { offerId, shareUrl, approvalToken } = creation.json();
    assert.equal(shareUrl, `https://kaptic.example/p/${offerId}`);
    assert(!shareUrl.includes(approvalToken));
    const propose = () => app.inject({ method: 'POST', url: `/offers/${offerId}/proposals`, payload: fixtureCaps });
    const stale = (await propose()).json();
    now += 60_000;
    const approve = (id: string, token?: string) => app.inject({ method: 'POST', url: `/proposals/${id}/approve`,
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });
    assert.equal((await approve(stale.id, approvalToken)).json().error.code, 'proposal_stale');
    const proposal = (await propose()).json();
    assert.equal(proposal.selected.cashRaw, '314000000');
    const publicResponse = await app.inject(`/offers/${offerId}`);
    assert.equal(publicResponse.json().proposal.id, proposal.id);
    for (const field of ['approvalToken', 'cashCap', 'tokenCap', 'cashFloorRaw', 'candidates']) assert(!publicResponse.body.includes(field));
    assert.equal((await approve(proposal.id)).statusCode, 403);
    assert.equal((await approve(proposal.id, 'a'.repeat(43))).statusCode, 403);
    const approved = await Promise.all([approve(proposal.id, approvalToken), approve(proposal.id, approvalToken)]);
    assert.equal(approved[0]?.statusCode, 200, approved[0]?.body);
    assert.deepEqual(approved[0]?.json(), approved[1]?.json());
    const invoice = approved[0]!.json();
    assert.equal(invoice.recipient, fixtureOffer.recipient);
    assert.equal(invoice.network, 'solana:devnet');
    assert.deepEqual(invoice.legs.map((leg: { amountRaw: string }) => leg.amountRaw), ['314000000', '30000']);
    assert.equal((await propose()).statusCode, 409);
    await app.close();

    const reopened = createApp(config, fixtureDeps(() => now));
    try {
      assert.deepEqual((await reopened.inject(`/invoices/${invoice.id}`)).json(), invoice);
      now = invoice.expiresAt;
      assert.equal((await reopened.inject(`/invoices/${invoice.id}`)).json().state, 'expired');
    } finally { await reopened.close(); }
  } finally { await app.close(); }
});

test('invalid payloads, missing demo mapping, and request limits fail without pricing', async (context) => {
  const app = createApp(fixtureConfig(), fixtureDeps());
  context.after(() => app.close());
  const invalid = await app.inject({ method: 'POST', url: '/offers', payload: { ...fixtureOffer, network: 'mainnet' } });
  assert.equal(invalid.statusCode, 400);
  const request = () => app.inject({ method: 'POST', url: '/market/preview', payload: { mint: 'other-mint', quantity: '10' } });
  const responses = [];
  for (let attempt = 0; attempt < 9; attempt++) responses.push(await request());
  assert.equal(responses[0]?.json().error.code, 'unsupported_mint');
  assert.equal(responses[8]?.statusCode, 429);
});
