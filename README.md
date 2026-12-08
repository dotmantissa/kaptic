# Kaptic

Kaptic helps Solana freelancers decide how much of a token payout to ask for directly in USDC. Share an offer from chat into the Android app, set your minimum, and send the payer a review link. Kaptic proposes the smallest **tested** direct-USDC amount that meets both sides' limits, or explains why it cannot recommend a split.

**Devnet demo.** Market prices describe mainnet tokens; settlement uses explicitly mapped devnet test mints. Kaptic does not execute swaps or move mainnet funds. A public signed Android APK and hosted demo are not published yet.

## Architecture

| Path | Responsibility |
| --- | --- |
| `apps/mobile` | Expo/React Native client from the official Solana Mobile Web3.js template. Imports Android text shares, stores the approval credential in SecureStore, and signs devnet transactions through Mobile Wallet Adapter. |
| `apps/server` | Fastify and SQLite service for market evidence, split calculations, offers, immutable proposals, and settlement. Serves the static landing at `/` and a separate Wallet Standard payer client at `/p/:offerId`. |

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

<img src="docs/screenshots/landing-1440.webp" width="640" alt="Desktop landing showing the three example payout cards beside the Kaptic headline">
<img src="docs/screenshots/landing-390.webp" width="195" alt="Narrow landing showing the headline first, then the payout example and coastal photo">

## Local Setup

Use Node `22.16+` (see `.nvmrc`), npm, and, for native builds, JDK 17 and the Android SDK. Each app has its own lockfile.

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
| `PUBLIC_ORIGIN`, `DATABASE_PATH` | Public base origin for share links and persistent SQLite path |
| `APK_DOWNLOAD_URL` | Optional direct, versioned public HTTPS `.apk` URL; omit until the exact artifact is verified |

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

The Node service serves the landing, payer page, and JSON API at one origin. Keep SQLite on a persistent volume, terminate TLS at a reverse proxy, and use a production `.env` stored outside version control. From the repository root:

```sh
docker build -t kaptic-server apps/server
docker volume create kaptic-data
docker run --env-file /path/to/kaptic-production.env \
  -e HOST=0.0.0.0 -e PORT=3000 -e DATABASE_PATH=/data/kaptic.sqlite \
  -p 127.0.0.1:3000:3000 -v kaptic-data:/data kaptic-server
```

Configure the TLS proxy for the same `PUBLIC_ORIGIN` before building the APK. With `EXPO_PUBLIC_KAPTIC_API_ORIGIN` set to that HTTPS origin, run `npm run prebuild:android -- --clean` in `apps/mobile`, then build and sign from `apps/mobile/android` for an ARM64 device. The Expo template's Gradle task can produce a **debug-signed** APK; do not publish it without re-signing with a securely stored release keystore. Use `apksigner` from Android Build Tools:

```sh
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
apksigner sign --ks "$KAPTIC_KEYSTORE" --out kaptic-v0.1.0.apk \
  app/build/outputs/apk/release/app-release.apk
apksigner verify --print-certs kaptic-v0.1.0.apk
```

The APK and keystore do not belong in Git.

Publish the version, size, and SHA-256 with the signed APK. Set `APK_DOWNLOAD_URL` and link the same asset here only after verifying signed-out download, installation, and opening the exact build on Android Chrome. Android may prompt the tester to allow installs from that browser. The landing remains in its unpublished state until then; the payer link is independent of the download.

## Credits

- Market marks, pool data, and trade timestamps: [CoinGecko API](https://www.coingecko.com/en/api). Size-specific proceeds estimates: [Jupiter](https://dev.jup.ag/).
- Landing photo: [Neist Point Lighthouse at sunset](https://commons.wikimedia.org/wiki/File:Isle_of_Skye_-_Neist_Point_Lighthouse_at_sunset_(50666980882).jpg) by Sanshiro Kubota, [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), resized, encoded as WebP, and cropped in the layout.
- Instrument Sans and Instrument Serif use the SIL Open Font License 1.1. See the licenses bundled with `apps/server/landing` and `apps/mobile/assets/fonts`.
