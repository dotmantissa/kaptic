# Kaptic Design Handoff

Kaptic helps Solana freelancers decide how much of a token payout to ask for directly in USDC. Use the Coastal Cliffs reference for composition and type, not for product content. [Product context](PRODUCT.md) explains the payout rules and [the README](README.md) tracks release readiness.

## Shared Brand

**Tideglass:** warm ivory and deep tidal petrol, with a citron accent for the one action or proposed USDC amount that matters most. Lilac identifies market estimates, always with an explicit label. The landing page is light and editorial; Android and the payer page use the same brand's dark surfaces with quieter decoration.

| Token | Hex | Use |
| --- | --- | --- |
| `canvas` | `#E8EEE4` | Light frame around the coastal photo |
| `paper` | `#F8F8F0` | Right column on web; primary type on dark surfaces |
| `night` | `#0B1518` | Web ink and dark app/payer canvas; ink on citron |
| `panel` | `#112629` | Dark cards and glass tint |
| `raised` | `#19363A` | Dark inputs and nested panels |
| `muted-day` | `#455B54` | Supporting text on ivory |
| `muted-night` | `#AAC0B6` | Supporting text on dark |
| `outline-night` | `#6C8F8A` | Functional input boundaries and dividers on dark |
| `citron` | `#DDF47D` | Primary CTA and featured proposed split; use `night` text on its fill |
| `lilac` | `#BEB6F6` | Labeled estimate text on dark only |
| `error-night` | `#FFB2A4` | Error text on dark, paired with a state and next action |
| `focus-day` | `#257061` | Light-mode control outline and focus ring; use citron focus on dark |

Copy these roles into CSS custom properties for the landing and payer pages and one theme module in the generated Android app. Don't introduce a token build pipeline for the MVP. Do not use citron text on ivory, or white text on citron. Solid reference pairs: ink on ivory **17.34:1**, supporting text on ivory **6.84:1**, ink on citron **15.26:1**, supporting text on `raised` **6.70:1**, lilac on `raised` **6.88:1**, and control outline on `raised` **3.64:1**. Recheck rendered states, especially text over the photo.

Use **Instrument Sans** for the wordmark, UI, and numbers. Use **Instrument Serif Italic** for the last hero line and the corner caption's second line, not for amounts or form labels. Use the sans font's 95% width on web only if the bundled font exposes that axis. Self-host licensed fonts with system fallbacks, and use tabular numerals for comparisons where supported. Keep the lowercase `kaptic` wordmark consistent.

## Landing Page `/`

### Copy and Content

| Element | Copy or content |
| --- | --- |
| Header | `kaptic` wordmark centered, without placeholder menu or profile buttons |
| Headline | **Get paid** / **in more than** / *project tokens.* |
| Lede | Share a token payout offer from chat. Set your USDC minimum and see whether a USDC + token split can meet it. |
| Primary CTA | **Download Android APK** with a small dark arrow tile inside the link |
| Supporting line | Android only · Devnet demo |
| Photo caption | **Know your** / *take-home.* |

Label the card stack **Illustrative offer**. The three cards show one decision in order, not a balance or a transaction history:

1. **Original offer** (petrol-tinted glass): `100,000 tokens` · `$500 reference value`.
2. **Your minimum** (solid dark petrol): `300 USDC directly` · `450 USDC estimated take-home target`.
3. **Proposed split** (citron with petrol ink): `314 USDC + 30,000 tokens` · `14 USDC above your minimum`.

The third card shows proposed payment legs, not a promise that the token leg will convert to cash. If the landing mentions the combined estimate, say **450 USDC estimated total if the token leg sells at the quoted proceeds**. The fixture assumes 136 USDC in token sale proceeds; no live quote, accepted deal, or completed payment is implied. Live data belongs in the product, not the hero. Drop the reference bank identity, banking claims, debit/invoice UI, fake navigation, and unrelated footer stats.

### Composition and Media

- At **1440×960**, use a `46% / 54%` grid with the photo on the left, an `8u` inset on the light frame, and a roughly `24u` panel radius. Treat `1u` as one CSS pixel at the reference size. One starting value is `--u: clamp(0.8px, min(0.069444vw, 0.104167svh), 1.1px)`. Use `min-height: 100svh` rather than locking the page height; the hero fits in one viewport at reference size and grows when content needs room.
- Use a rights-cleared, self-hosted golden-hour clifftop meadow photo with the lighthouse visible above the sea. Use cover, centered by default and starting at `50% 32%` on narrower crops. Arrange the cards in the upper-middle of the panel with small offsets, keeping the lighthouse and all amounts visible. Put the large caption in the lower-left over a `night` scrim at 74% opacity or more behind the text. Use `panel` at 94% opacity for the single glass card, with a solid fallback. No remote video, animated scenery, or dust layer. Record the image provenance and font licenses; serve an optimized responsive still with intrinsic dimensions.
- Center the right column's roughly `64u` headline and italic accent with tight leading, a short lede, and the CTA below it. Use a grid or flex layout to center the entire link; the hover state translates only vertically. Leave the Android/devnet line near the bottom. Use an outlined citron pill with at least a `48px` high hit area; the arrow tile is decorative, not a nested button.
- Below `60rem`, put the copy, download, and platform note first, then stack the photo below. Keep that same reading order in the HTML at all sizes; the photo is decorative, but the example cards are real text in a labeled group. Reduce card overlap and allow text to wrap on narrow screens. Never crop essential text to fit the viewport.
- Keep all content and the link usable without JavaScript. If time allows, add one short Web Animations entrance (about `700ms` total) for the header, headline lines, copy, and cards. No delayed reveal of the download. Use settled styles by default, remove finished effects, and skip entrance and hover lift for `prefers-reduced-motion`.

### Download States

Before publication, show **Android APK not published yet** as non-interactive text, not a dead button. The submission version must link directly to a versioned public signed `.apk`, without requiring GitHub sign-in, a wallet, or another page. Use the same release asset in the README. Publish the version, file size, and checksum with the release. Keep the Android-only label on desktop and mobile; don't redirect by device or imply an iOS or store release.

### Bundled Media

[Neist Point Lighthouse at sunset](https://commons.wikimedia.org/wiki/File:Isle_of_Skye_-_Neist_Point_Lighthouse_at_sunset_(50666980882).jpg) by Sanshiro Kubota ([CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)) is resized, encoded as WebP, and cropped by the layout. The web fonts are local Latin WOFF2 subsets with OFL 1.1 notices in `apps/server/landing`. Android bundles Instrument Sans with its OFL in `apps/mobile/assets/fonts`.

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

- **Desktop:** At `1440×960`, the entire hero fits without clipping, the lighthouse stays visible, and the CTA stays centered at rest, hover, and focus. Cards, copy, and the download fit at desktop and tablet sizes without overlap obscuring information.
- **Mobile web:** At `390×844` and `320px` wide, copy and download precede the photo, the layout has no horizontal overflow, and the labels and example amounts remain legible. Check narrow-window reflow at `200%` zoom, keyboard focus and activation, dark and light contrast (`4.5:1` for normal text and `3:1` for functional outlines), reduced motion, and JavaScript disabled.
- **Android:** On a small Android device or emulator with large text and TalkBack, walk from imported offer to verified devnet receipt and a genuine refusal. The UI distinguishes direct USDC, token amounts, and quoted estimates; the labels still work without color.
- **Distribution:** On Android Chrome while signed out, download from the landing CTA, install the exact signed APK on a clean supported device, and open it. Check that the README links to the same artifact and that the payer route still opens the payment review independently.
