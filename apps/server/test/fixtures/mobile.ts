import assert from 'node:assert/strict';
import { readConfig } from '../../src/config.js';
import { createApp } from '../../src/http/app.js';
import { HttpError } from '../../src/http/error.js';
import { fixtureCaps, fixtureConfig, fixtureDeps, fixtureOffer } from './run.js';

const config = readConfig({ PORT: process.env.KAPTIC_QA_PORT ?? '43193' });
const publicOrigin = `http://127.0.0.1:${config.port}`;
const settlementDisabled = async () => {
  throw new HttpError(503, 'qa_settlement_disabled', 'The local fixture does not sign, broadcast, or confirm payments.');
};
const app = createApp({ ...fixtureConfig(), publicOrigin }, {
  ...fixtureDeps(Date.now),
  settlement: {
    build: settlementDisabled, height: settlementDisabled, broadcast: settlementDisabled, verify: settlementDisabled,
  },
});

async function seed(cashCap: string, expectedCash: string | null) {
  const offer = await app.inject({ method: 'POST', url: '/offers', payload: fixtureOffer });
  assert.equal(offer.statusCode, 201, offer.body);
  const { offerId, shareUrl } = offer.json<{ offerId: string; shareUrl: string }>();
  const proposal = await app.inject({
    method: 'POST', url: `/offers/${offerId}/proposals`, payload: { ...fixtureCaps, cashCap },
  });
  assert.equal(proposal.statusCode, 201, proposal.body);
  const { selected, refusal } = proposal.json<{
    selected: { cashRaw: string; tokenRaw: string } | null; refusal: string | null;
  }>();
  assert.equal(selected?.cashRaw ?? null, expectedCash);
  assert.equal(selected?.tokenRaw ?? null, expectedCash === null ? null : '30000');
  assert.equal(refusal, expectedCash === null ? 'cash_floor_above_cap' : null);
  return shareUrl;
}

try {
  const feasible = await seed('320', '314000000');
  const refused = await seed('299', null);
  await app.listen({ host: '127.0.0.1', port: config.port });
  console.info(JSON.stringify({
    mode: 'synthetic_mobile_qa', publicOrigin, feasible, refused,
    shareText: `Mint: ${fixtureOffer.mint}\nQuantity: ${fixtureOffer.quantity}`,
  }));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().catch(() => { process.exitCode = 1; }));
  }
} catch (error) {
  await app.close();
  throw error;
}
