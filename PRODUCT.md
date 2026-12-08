# Kaptic

<!-- impeccable:product-schema 1 -->

## Platform

android

## Users

Solana freelancers negotiating compensation offered in project tokens, and the clients paying them. The freelancer uses the Android app; the client can review and pay from the web link with an existing compatible wallet.

## Product Purpose

Show how much of a token payout the freelancer needs directly in USDC, then find the smallest tested direct amount that fits both sides' limits. Give both sides one exact set of terms to review before signing.

## Capabilities and Constraints

- Compare CoinGecko reference prices with exact-size Jupiter proceeds. An estimate is not a sale or a settled balance.
- Require an exact mint and quantity. Decline to recommend a split when market evidence or payer budget is insufficient.
- Freeze approved terms and verify both exact transfers in a single Solana devnet transaction. No mainnet payments or swap execution.
- Keep the landing page's example illustrative and the payer route independent of Android installation.

## Evidence on Hand

Deterministic fixtures cover the split, negotiation, and receipt checks. A consented comparison and real device/browser receipts are not yet verified.
