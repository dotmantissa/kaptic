# Kaptic Design

Kaptic helps Solana freelancers decide how much of a token payout to ask for directly in USDC. The [README](README.md#architecture) documents the payout rules, architecture, and release status.

## Shared Brand

**Tideglass:** warm ivory and deep tidal petrol, with a citron accent for the main action or proposed USDC amount. Lilac distinguishes estimates and the illustrative token leg, always with an explicit label. The landing alternates a dark editorial opening with a light process section. Android and the payer page use the same brand with quieter decoration.

| Token | Hex | Use |
| --- | --- | --- |
| `paper` | `#F8F8F0` | Light landing section and primary type on dark surfaces |
| `night` | `#0B1518` | Dark web/app/payer canvas and ink on light or citron |
| `panel` | `#112629` | Dark figure and app panels |
| `raised` | `#19363A` | Dark inputs and nested panels |
| `muted-day` | `#455B54` | Supporting text on ivory |
| `muted-night` | `#AAC0B6` | Supporting text on dark |
| `outline-night` | `#6C8F8A` | Functional input boundaries and dividers on dark |
| `citron` | `#DDF47D` | Primary CTA and featured proposed split; use `night` text on its fill |
| `lilac` | `#BEB6F6` | Labeled estimate text on dark only |
| `error-night` | `#FFB2A4` | Error text on dark, paired with a state and next action |
| `focus-day` | `#257061` | Light-mode control outline and focus ring; use citron focus on dark |

Copy these roles into CSS custom properties for the landing and payer pages and one theme module in the Android app. Don't introduce a token build pipeline. Do not use citron text on ivory, or white text on citron. Solid reference pairs: ink on ivory **17.34:1**, supporting text on ivory **6.84:1**, ink on citron **15.26:1**, supporting text on `raised` **6.70:1**, lilac on `raised` **6.88:1**, and control outline on `raised` **3.64:1**. Recheck rendered labels, download and focus states.

Use **Instrument Sans** for the wordmark, UI, and numbers. Use **Instrument Serif Italic** for editorial accents, not amounts or form labels. Self-host licensed fonts with system fallbacks, and use tabular numerals for comparisons where supported. Keep the lowercase `kaptic` wordmark consistent.

## Landing Page `/`

### Composition, Content and Motion

- Keep the headline and Android action first in reading order. The opening pairs editorial type with one large **Illustrative offer** figure. Below `63rem`, stack the figure after the download. A light section explains share, set a floor, and review the split.
- Keep the example numbers as HTML text: `100,000 tokens` at `$500` reference value, `300 USDC` minimum and `450 USDC` estimated target, then `314 USDC + 30,000 tokens` with `14 USDC` above the minimum. This shows proposed legs only, not live pricing, acceptance or payment.
- Use original vector linework, not stock imagery. Trace the incoming offer into two legs, pulse the endpoints, and settle the result once on entry. Use citron for direct USDC and lilac for the token leg; labels distinguish both without color. Keep the download visible immediately and skip spatial motion for `prefers-reduced-motion`. No animation loop, parallax, or JavaScript dependency.

### Download States

Before publication, show **Android APK not published yet** as non-interactive text, not a dead button. The submission version must link directly to a versioned public signed `.apk`, without requiring GitHub sign-in, a wallet, or another page. Use the same release asset in the README. Publish the version, file size, and checksum with the release. Keep the Android-only label on desktop and mobile; don't redirect by device or imply an iOS or store release.

### Bundled Media

The decorative split diagram is inline SVG. The web fonts are local Latin WOFF2 subsets with OFL 1.1 notices in `apps/server/landing`. Android bundles Instrument Sans with its OFL in `apps/mobile/assets/fonts`.

## Android and Payer UI

Carry over the stacked card hierarchy, not the landscape behind forms. Use the `night` canvas, `panel` cards with `12–16dp` corners, `raised` controls, `16–20dp` content padding, and one citron primary action per screen. Prefer tonal surface changes to shadows or gradients. Use flat, legible typography and show amounts with their units. Apply the dark tokens and wordmark to the minimal payer page too; a payer who opens `/p/:offerId` should be able to continue without downloading Kaptic.

| Screen | Information and primary action |
| --- | --- |
| Import | Accept the Android share intent or offer a paste action. Ask for the exact mint and quantity if missing; don't guess a ticker or start with an account tour. |
| Evaluate | Show `Reference value` next to `Estimated proceeds at this size`, then labeled USDC minimum and estimated target fields. Keep CoinGecko attribution, timestamp, and evidence accessible. Distinguish missing data from zero. |
| Review split | Restack the hero's offer → constraints → split cards vertically. Lead with proposed USDC, then the token quantity and extra USDC above the floor. Keep the estimate separate. Offer share or explicit approval according to the current proposal state. |
| Pay and verify | Display both exact amounts, recipient, and **Devnet** before opening the wallet. Show pending after submission and **Paid** only after both legs are verified. Put the verified receipt and transaction reference on the confirmation screen. |

Use explicit labels and recovery actions for loading, incomplete or stale data, no feasible tested split, disconnected wallet, cancellation, expired terms, pending, and failed or mismatched receipts. Keep draft inputs when a quote fails. Respect Android system insets, large text, back handling, keyboard, and reduced motion. Use at least `48×48dp` targets and verify TalkBack reads the amount, unit, and status together. Do not add portfolio tabs, price tickers, or marketing art to task screens.

## Build Acceptance

- **Desktop:** At `1440×960`, the full split figure and download fit without clipping or overlap. The trace settles into a legible static diagram.
- **Mobile web:** At `390×844` and `320px` wide, copy and download precede the figure, the layout has no horizontal overflow, and the labels and amounts remain legible. Check narrow-window reflow, keyboard focus and activation, reduced motion, and JavaScript disabled.
- **Android:** On a small Android device or emulator with large text and TalkBack, walk from imported offer to verified devnet receipt and a genuine refusal. The UI distinguishes direct USDC, token amounts, and quoted estimates; the labels still work without color.
- **Distribution:** On Android Chrome while signed out, download from the landing CTA, install the exact signed APK on a clean supported device, and open it. Check that the README links to the same artifact and that the payer route still opens the payment review independently.
