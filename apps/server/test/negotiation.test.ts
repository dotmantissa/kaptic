import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/http/app.js';
import { testPersistence } from './fixtures/persistence.js';
import { fixtureCaps, fixtureConfig, fixtureDeps, fixtureOffer, fixtureTime } from './fixtures/run.js';

testPersistence('creator freezes exact terms once; reloads retain the same invoice', async (config) => {
  let now = fixtureTime;
  const deps = fixtureDeps(() => now);
  const evaluating = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let holdEvaluation = false;
  const fixtures = { ...deps, market: {
    preview: deps.market.preview.bind(deps.market),
    async evaluate(...args: Parameters<typeof deps.market.evaluate>) {
      if (holdEvaluation) {
        evaluating.resolve();
        await resume.promise;
      }
      return deps.market.evaluate(...args);
    },
  } };
  const app = createApp(config, fixtures);
  const peer = config.databaseUrl ? createApp(config, fixtures) : app;
  try {
    if (peer !== app) await Promise.all([app.ready(), peer.ready()]);
    const creation = await app.inject({ method: 'POST', url: '/offers', payload: fixtureOffer });
    assert.equal(creation.statusCode, 201, creation.body);
    const { offerId, shareUrl, approvalToken } = creation.json();
    assert.equal(shareUrl, `https://kaptic.example/p/${offerId}`);
    assert(!shareUrl.includes(approvalToken));
    const propose = (server = app) => server.inject({ method: 'POST', url: `/offers/${offerId}/proposals`, payload: fixtureCaps });
    const stale = (await propose()).json();
    now += 60_000;
    const approve = (id: string, token?: string, server = app) => server.inject({ method: 'POST', url: `/proposals/${id}/approve`,
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });
    assert.equal((await approve(stale.id, approvalToken)).json().error.code, 'proposal_stale');
    const proposal = (await propose()).json();
    assert.equal(proposal.selected.cashRaw, '314000000');
    const publicResponse = await app.inject(`/offers/${offerId}`);
    assert.equal(publicResponse.json().proposal.id, proposal.id);
    for (const field of ['approvalToken', 'cashCap', 'tokenCap', 'cashFloorRaw', 'candidates']) assert(!publicResponse.body.includes(field));
    assert.equal((await approve(proposal.id)).statusCode, 403);
    assert.equal((await approve(proposal.id, 'a'.repeat(43))).statusCode, 403);
    const alternative = (await propose(peer)).json();
    holdEvaluation = true;
    const lateProposal = propose(peer);
    await Promise.race([evaluating.promise, lateProposal.then(() => { throw new Error('Proposal did not reach evaluation'); })]);
    const approved = await Promise.all([approve(proposal.id, approvalToken), approve(proposal.id, approvalToken, peer)]);
    assert.equal(approved[0]?.statusCode, 200, approved[0]?.body);
    assert.deepEqual(approved[0]?.json(), approved[1]?.json());
    const invoice = approved[0]!.json();
    assert.equal(invoice.recipient, fixtureOffer.recipient);
    assert.equal(invoice.network, 'solana:devnet');
    assert.deepEqual(invoice.legs.map((leg: { amountRaw: string }) => leg.amountRaw), ['314000000', '30000']);
    resume.resolve();
    assert.equal((await lateProposal).json().error.code, 'offer_frozen');
    assert.equal((await propose()).statusCode, 409);
    assert.equal((await approve(alternative.id, approvalToken, peer)).statusCode, 409);
    if (peer !== app) await peer.close();
    await app.close();

    const reopened = createApp(config, fixtureDeps(() => now));
    try {
      assert.deepEqual((await reopened.inject(`/invoices/${invoice.id}`)).json(), invoice);
      now = invoice.expiresAt;
      assert.equal((await reopened.inject(`/invoices/${invoice.id}`)).json().state, 'expired');
    } finally { await reopened.close(); }
  } finally {
    resume.resolve();
    if (peer !== app) await peer.close();
    await app.close();
  }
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
