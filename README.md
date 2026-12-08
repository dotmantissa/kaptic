# Kaptic

Kaptic helps Solana freelancers decide how much of a token payout to ask for directly in USDC. Share an offer from chat into the Android app, set your minimum, and send the payer a review link. Kaptic proposes the smallest **tested** direct-USDC amount that meets both sides' limits, or explains why it cannot recommend a split.

**Devnet demo.** The landing, payer page, and API are hosted at [kaptic.vercel.app](https://kaptic.vercel.app) with Neon PostgreSQL. Live quotes and devnet payments still require provider credentials and test mint mappings. Kaptic does not execute swaps or move mainnet funds.

**[Download the signed Android APK](https://github.com/dotmantissa/kaptic/releases/download/v0.1.0-preview.1/kaptic-v0.1.0-preview.1.apk)** (`v0.1.0-preview.1`, Android 7.0+, ARM64 and x86_64). The [prerelease notes](https://github.com/dotmantissa/kaptic/releases/tag/v0.1.0-preview.1) include the SHA-256 checksum. The published build launched and imported Android text shares without Metro on an Android 11 x86_64 emulator. If Android reports a signature conflict with a debug build, uninstall that build first; this clears its local app data.

## Architecture

| Path | Responsibility |
| --- | --- |
| `apps/mobile` | Expo/React Native client from the official Solana Mobile Web3.js template. Imports Android text shares, stores the approval credential in SecureStore, and signs devnet transactions through Mobile Wallet Adapter. |
| `apps/server` | Fastify service backed by SQLite locally or PostgreSQL on Vercel. Serves market evidence, split calculations, negotiation and settlement APIs, the landing at `/`, and the Wallet Standard payer client at `/p/:offerId`. |

The solver uses integer base units and decimal price coefficients. At each tested token quantity it computes the direct USDC needed to reach the estimated take-home target while honoring the direct-USDC floor. It rejects candidates that exceed the payer's cash or token cap or the original offer's marked value. Among feasible candidates, it selects the one requiring the least additional USDC, not a global optimum across unquoted sizes.

`POST /offers` returns a public review link and a separate approval credential. The server stores the credential's digest; sharing the link does not grant approval. Approval freezes one proposal into an invoice. The server records the signed transaction before relaying it and checks the confirmed devnet transaction against the invoice: payer, recipient, mints, exact transfer amounts, and reference. A retry relays the same signed transaction rather than issuing a second payment.

## How It Works

1. The recipient shares or pastes a message with an exact `Mint:` and `Quantity:`, sets a direct-USDC floor and a combined take-home target, and creates an offer.
2. The payer opens `/p/:offerId` in Android Chrome with a compatible wallet, connects on devnet, and enters their own caps. No Kaptic installation is needed. The Android app also supports this payer flow for a local demo.
3. CoinGecko API supplies token and USDC marks, pool evidence, and recent trades. Jupiter supplies conservative, quote-only estimates at the tested sizes. Stale evidence or a missing route never counts as zero proceeds.
4. The recipient reviews and approves one immutable mixed proposal. Solana Mobile Wallet Adapter signs a transaction for the exact test legs. Kaptic reports **Paid** only after devnet RPC confirms both transfers and the invoice reference.

The landing example is illustrative: `314 USDC + 30,000 tokens` delivers `14 USDC` more than the requested `300 USDC` directly. The token leg must still be sold to realize its quoted proceeds. It is not a live quote or a reported customer result.

## Browser Previews

The landing in Chromium at `1440×960` and `390px` wide. These are web captures, not evidence of an installed APK.

<img src="docs/screenshots/landing-1440.webp" width="640" alt="Desktop landing with the headline and Android download next to an illustrated two-leg payout">
<img src="docs/screenshots/landing-390.webp" width="195" alt="Narrow landing with the headline and Android download above the split illustration">

## Local Setup

Use Node 22 (at least `22.16`; see `.nvmrc`), npm, and, for native builds, JDK 17 and the Android SDK. Each app has its own lockfile.

```sh
cd apps/server
npm ci
npm run build
npm test
npm start
```

`http://localhost:3000/` serves the landing, `/healthz` reports liveness, and a created `/p/:offerId` opens the payer page. The tests use synthetic market data and receipt fixtures, so they do not need API keys, a wallet, or RPC access. For live pricing and devnet invoices, copy `apps/server/.env.example` to `apps/server/.env` and set:

| Variables | Purpose |
| --- | --- |
| `COINGECKO_PRO_API_KEY`, `JUPITER_API_KEY` | Server-only market credentials |
| `MARKET_PAYOUT_MINT` | The exact supported Solana mainnet pricing mint |
| `DEVNET_USDC_TEST_MINT`, `DEVNET_PAYOUT_TEST_MINT` | Distinct classic SPL devnet mints; use 6 decimals for test USDC and the mainnet payout mint's decimals for the test payout token |
| `SOLANA_MAINNET_RPC_URL`, `SOLANA_DEVNET_RPC_URL` | Read-only mainnet pricing metadata and pinned devnet settlement RPC, respectively |
| `PUBLIC_ORIGIN` | Canonical HTTPS share origin; defaults to localhost locally and the project domain in Vercel production |
| `DATABASE_URL`, `DATABASE_PATH` | PostgreSQL connection URL or, when unset, local SQLite file path |
| `APK_DOWNLOAD_URL` | Optional direct, versioned public HTTPS `.apk` URL; omit until the exact artifact is verified |

To run the same persistence tests against PostgreSQL, set `KAPTIC_TEST_DATABASE_URL` to a dedicated test database's direct connection URL before running `npm test`. These tests create and drop isolated schemas and use separate connections to check concurrency. Do not use the production connection for tests.

From `apps/mobile`, install and check the Android app:

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run format:check
npm run prebuild:android -- --clean
npm run export:android
```

Configure `EXPO_PUBLIC_KAPTIC_API_ORIGIN` from `apps/mobile/.env.example`. This is a public URL, not a place for secrets. Use the same HTTPS origin as the server for browser wallet and release tests. For a native development build against the local server, `adb reverse tcp:3000 tcp:3000` and `http://127.0.0.1:3000` let a connected device reach the server; browser wallet tests still require HTTPS. Run `npm run android` to build, install, and start Metro for a connected Android device or emulator.

### Synthetic Android QA

Use an ABI-matched debug build on a connected Android device or emulator to exercise share intake, market preview, and split review without provider keys. On an x86_64 emulator, build for x86_64: an ARM64-only APK can install through translation but fail to load React Native at startup. Start the fixture server from the repository root:

```sh
cd apps/server
npm run qa:mobile
```

From the repository root in another terminal:

```sh
adb reverse tcp:43193 tcp:43193
cd apps/mobile
EXPO_PUBLIC_KAPTIC_API_ORIGIN=http://127.0.0.1:43193 npm run android
```

Share the emitted `shareText` or paste it into Kaptic. The `feasible` link shows 314 USDC plus 30,000 tokens; the `refused` link shows a cash-cap refusal. Restart the fixture for new links with fresh proposals. This loopback-only fixture uses synthetic quotes and disables transaction creation, broadcast, and receipt verification. Use the live devnet setup below to test payment.

## Devnet Walkthrough

The test suite verifies synthetic negotiation and settlement cases. The walkthrough below requires configured live providers and devnet wallets; device and browser signing have not yet been verified on Android.

- Use two distinct disposable devnet wallets with Mobile Wallet Adapter support. Initialize both wallets' associated token accounts for both classic SPL test mints. Give the payer enough test tokens for both legs and devnet SOL for fees. Never reuse production keys.
- Share an offer message with `Mint: <configured mainnet mint>` and `Quantity: <exact amount>` on separate lines, or paste it into the app. Confirm the mint and quantity, check the market evidence, and create the offer from the recipient wallet.
- Open the share link in Android Chrome, propose from the payer wallet, and refresh and approve the proposal in Kaptic. Sign from the payer page and check the confirmed receipt on devnet. Repeat in the native app with a **different** offer and invoice; do not pay the same invoice twice.
- Check a refusal (for example, a direct-USDC cap below the floor). Record the real device, wallet, cluster, time, and separate verified signatures before claiming either wallet path works.

## Deployment And APK

The landing, payer page, and JSON API share one HTTPS origin. On Vercel, set the project root to `apps/server` for a Git import, or link and deploy from that directory with the Vercel CLI:

```sh
cd apps/server
vercel link
vercel env add DATABASE_URL --environment production --sensitive
vercel deploy --prod
```

Paste a dedicated Neon database's pooled connection URL at the secret prompt. The server verifies TLS for remote PostgreSQL and creates its tables on first startup. Transactions serialize proposal freezing and receipt crediting across instances. SQLite is rejected on Vercel; setting `DATABASE_URL` does not migrate local data. Keep Vercel system environment variables enabled for share URL generation, or set `PUBLIC_ORIGIN` to the canonical HTTPS domain. Preview environments need a separate database secret. Without market credentials and the devnet mint mappings, the landing and liveness remain available but live quotes and payments do not.

For single-instance self-hosting with SQLite, keep the file on a persistent volume, terminate TLS at a reverse proxy, and store production variables outside the repository. From the repository root:

```sh
docker build -t kaptic-server apps/server
docker volume create kaptic-data
docker run --env-file /path/to/kaptic-production.env \
  -e HOST=0.0.0.0 -e PORT=3000 -e DATABASE_PATH=/data/kaptic.sqlite \
  -p 127.0.0.1:3000:3000 -v kaptic-data:/data kaptic-server
```

Verify the public HTTPS origin before building the APK. Export `EXPO_PUBLIC_KAPTIC_API_ORIGIN` with that origin, run `npm run prebuild:android -- --clean` in `apps/mobile`, then build and sign from `apps/mobile/android`. The Expo template's Gradle task can produce a **debug-signed** APK; do not publish it without re-signing with a securely stored release keystore. Use a recent Android Build Tools release:

```sh
EXPO_NO_DOTENV=1 ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64
zipalign -P 16 -f 4 app/build/outputs/apk/release/app-release.apk kaptic-aligned.apk
apksigner sign --ks "$KAPTIC_KEYSTORE" --out kaptic-release.apk kaptic-aligned.apk
apksigner verify --print-certs kaptic-release.apk
zipalign -c -P 16 4 kaptic-release.apk
sha256sum kaptic-release.apk
```

The APK and keystore do not belong in Git.

Publish the version, size, and SHA-256 with the signed APK. Set `APK_DOWNLOAD_URL` and link the same asset here only after checking signed-out delivery, comparing the uploaded digest, and installing and opening the build on Android. Android may prompt the tester to allow installs from the browser. Without the variable, the landing shows an unpublished state; the payer link is independent of the download.

## Credits

- Market marks, pool data, and trade timestamps: [CoinGecko API](https://www.coingecko.com/en/api). Size-specific proceeds estimates: [Jupiter](https://dev.jup.ag/).
- Instrument Sans and Instrument Serif use the SIL Open Font License 1.1. See the licenses bundled with `apps/server/landing` and `apps/mobile/assets/fonts`.
