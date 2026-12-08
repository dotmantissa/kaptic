import { Keypair } from '@solana/web3.js';
import { MAINNET_USDC } from '../../src/adapters/coingecko.js';
import { ProviderError } from '../../src/adapters/provider.js';
import { readConfig } from '../../src/config.js';
import { MarketEvaluation } from '../../src/services/evaluate.js';

export const fixtureTime = Date.parse('2026-12-08T12:00:00Z');
export const fixtureMint = Keypair.generate().publicKey.toBase58();
export const fixtureCashMint = Keypair.generate().publicKey.toBase58();
export const fixturePayoutMint = Keypair.generate().publicKey.toBase58();
export const fixturePayer = Keypair.generate();
export const fixtureRecipient = Keypair.generate();
export const fixtureOffer = {
  mint: fixtureMint, quantity: '100000', cashFloor: '300', combinedTarget: '450', recipient: fixtureRecipient.publicKey.toBase58(),
};
export const fixtureCaps = { cashCap: '320', tokenCap: '30000', payer: fixturePayer.publicKey.toBase58() };

export const fixtureConfig = (databasePath = ':memory:') => readConfig({
  PUBLIC_ORIGIN: 'https://kaptic.example', DATABASE_PATH: databasePath, MARKET_PAYOUT_MINT: fixtureMint,
  DEVNET_USDC_TEST_MINT: fixtureCashMint, DEVNET_PAYOUT_TEST_MINT: fixturePayoutMint,
});

export function fixtureDeps(now = () => fixtureTime) {
  const quotes = new Map([[100_000n, '424000000'], [7_500n, '37000000'], [15_000n, '71000000'],
    [22_500n, '104000000'], [30_000n, '136000000']]);
  return {
    now,
    mainnet: { mintDecimals: async (mint: string) => mint === MAINNET_USDC ? 6 : 0 },
    devnet: { mintDecimals: async (mint: string) => mint === fixtureCashMint ? 6 : 0 },
    market: new MarketEvaluation({
      async snapshot(mint) {
        return { source: 'CoinGecko API', network: 'solana:mainnet', mint, usdcMint: MAINNET_USDC, tokenPriceUsd: '0.005',
          usdcPriceUsd: '1', pool: { name: 'Synthetic fixture', address: fixtureMint, reserveUsd: null },
          tradeAt: now() - 1_000, observedAt: now(), expiresAt: now() + 60_000 };
      },
    }, {
      async quote(mint, amount) {
        const proceeds = quotes.get(amount);
        if (!proceeds) throw new ProviderError('no_route', 'Synthetic missing size');
        return { source: 'Jupiter', inputMint: mint, outputMint: MAINNET_USDC, inAmount: amount.toString(), outAmount: proceeds,
          minimumOutAmount: null, estimatedAmount: proceeds, observedAt: now(), expiresAt: now() + 60_000 };
      },
    }, now),
  };
}
