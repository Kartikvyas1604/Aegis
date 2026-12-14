# Brand — AEGIS

Non-custodial, hardware-enclave (`secp256r1`) transaction firewall for Solana wallets and autonomous AI trading agents, dynamically gated by live CoinGecko Analyst data.

_Palette re-specified by the user on 2026-12-14 (Ember Slate). Typography from the 2026-12-09 brand pass. Update via re-running `brand-design` or editing this file + `src/global.css` together._

## Palette — Ember Slate

**Vibe:** security console — dark slate surfaces, one disciplined ember accent.
**Category:** defi / security · **Mood:** serious + technical
**Seeds (user-specified):** `#222831` ink · `#393E46` slate · `#FD7014` ember · `#EEEEEE` paper

### Color roles (the logic)

| Color | Role | Rule |
|---|---|---|
| `#222831` ink | Canvas: `background` (dark) · `foreground` (light) | Everything recedes onto it; never used as a fill on top of cards |
| `#393E46` slate | Elevation: `card`, `popover`, `input`, `border` family | The only elevated surface tone; depth comes from this, not shadows |
| `#FD7014` ember | THE accent: `primary`, `ring`, active states | Used with discipline — primary CTAs, focus ring, active tab, armed states. Never a full-screen fill, never behind body text |
| `#EEEEEE` paper | Text: `foreground` (dark) · canvas (light) | Text is paper-on-ink; in light mode the roles flip |

Semantic states are tuned per theme so every pair passes AA on its canvas: success `#3DD47F`/`#0E7A45`, warning `#F5B23F`/`#8A5A00`, danger `#FF6B6B`/`#C0292F`, destructive solid `#D93843`/`#C62828` (white labels). Hardware `secp256r1` events keep the violet token (`#A78BFA`/`#6D4AD6`, spec §5A).

### Seeds

| Role | Dark (hero mode) | Light |
|---|---|---|
| background | `#222831` | `#EEEEEE` |
| card (elevated) | `#393E46` | `#FFFFFF` |
| primary | `#FD7014` | `#A4490D` (ember, darkened for text contrast) |
| primary-foreground | `#222831` (ink label on ember) | `#FFFFFF` |
| foreground | `#EEEEEE` | `#222831` |

### Tokens (applied to `src/global.css` via uniwind `@layer theme` / `@variant`)

Utilities are generated straight from the variables: `bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-primary`, `text-success`, `text-danger`, `ring-ring`, etc. Backups: `src/global.css.chromium.bak` (previous brand).

**Dark mode (hero):**

```css
--color-background: #222831;
--color-card: #393E46;
--color-popover: #454A51;
--color-muted: #2E333C;
--color-secondary: #434144;
--color-accent: #514440;
--color-input: #2E333C;
--color-border: #3F444B;
--color-foreground: #EEEEEE;
--color-muted-foreground: #A8B0BB;
--color-primary: #FD7014;
--color-primary-foreground: #222831;
--color-ring: #FD7014;
--color-success: #3DD47F;
--color-warning: #F5B23F;
--color-danger: #FF6B6B;
--color-destructive: #D93843;
--color-hardware: #A78BFA;
```

**Light mode:**

```css
--color-background: #EEEEEE;
--color-card: #FFFFFF;
--color-popover: #FFFFFF;
--color-muted: #E4E5E3;
--color-secondary: #EFE9E5;
--color-accent: #EFE4DD;
--color-input: #E3E3E4;
--color-border: #AEB0B3;
--color-foreground: #222831;
--color-muted-foreground: #4A5058;
--color-primary: #A4490D;
--color-primary-foreground: #FFFFFF;
--color-ring: #A4490D;
--color-success: #0E7A45;
--color-warning: #8A5A00;
--color-danger: #C0292F;
--color-destructive: #C62828;
--color-hardware: #6D4AD6;
```

### Contrast check (WCAG AA verified)

| Pair | Dark | Light |
|---|---|---|
| foreground / background | 12.78:1 ✓ | 12.78:1 ✓ |
| muted-foreground / background | 6.78:1 ✓ | 7.02:1 ✓ |
| primary / background | 5.30:1 ✓ | 5.25:1 ✓ (text-safe ≥4.5) |
| primary-foreground / primary | 5.30:1 ✓ | 5.94:1 ✓ |
| border / background | 1.51:1 ✓ | 1.94:1 ✓ |
| success / warning / danger text on background | 7.6 / 8.0 / 5.4:1 ✓ | all ≥4.5:1 ✓ |

## Typography — Inter + JetBrains Mono (professional pass, 2026-12-14)

- **Display (screen titles):** Inter 700 (`font-display`) — clean geometric authority, tracking-tight
- **Body / UI:** Inter 400 (`font-body`), emphasis Inter 500/600 (`font-medium`/`font-semibold`)
- **Data (balances, prices, addresses, signatures):** JetBrains Mono 400 (`font-mono`) — tabular by nature

The earlier decorative pairing (Caesar Dressing + Xanh Mono) was retired at the user's direction — its metrics caused cramped/overlapping text on device and didn't read as professional for a security product. Wired via `@expo-google-fonts/inter` + `@expo-google-fonts/jetbrains-mono` + `expo-font` in `src/app/_layout.tsx` (bundled in the APK — no runtime fetch, no FOUT). CSS variables: `--font-display`, `--font-body`, `--font-medium`, `--font-semibold`, `--font-bold`, `--font-mono`, `--font-mono-medium` in `@theme`.

**Numeric discipline (critical):** JetBrains Mono is monospaced, so every number is naturally tabular. Still set `fontVariant: ['tabular-nums']` (spec §5A) on all live-updating values. Inter is never used for data-dense numerals; JetBrains Mono is never used for long body copy.

### Logo

The wordmark is now a designed lockup — `AegisLogo` (`src/components/brand/aegis-logo.tsx`): an **ember shield with an "A" negative on the ink rounded-square** (`AegisMark`, pure SVG, fixed brand colors identical in both themes) beside "AEGIS" set in Inter bold with wide tracking. The same geometry ships as the app icon (`assets/images/icon.svg` → `icon.png`, wired in `app.json` with a `#222831` adaptive-icon background). Don't re-typeset the wordmark in other fonts — use the lockup component.

### Type scale (recommended)

| Role | Class | Use |
|---|---|---|
| Display | `text-2xl font-display tracking-tight` | Screen titles — one per screen |
| H1 (page) | `text-xl font-display tracking-tight` | Feature headers |
| H2 (section) | `text-base font-semibold` | Section breaks |
| H3 (subsection) | `text-sm font-medium` | Card titles |
| Body | `text-sm font-body` | Default UI text |
| Reading | `text-base leading-6 font-body` | Long-form onboarding copy |
| Small / caption | `text-xs text-muted-foreground font-body` | Meta, timestamps, attribution |
| Data | `font-mono tabular-nums` | Balances, prices, bps, signatures |

## Gradients (restrained — technical mood)

Two gradients derived from Ember Slate. On native, render with `expo-linear-gradient` using the stop colors `--color-glow` and `--color-accent-b`; on web the strings in `@theme static` apply directly.

### Background gradient (subtle — "ember glow")

```css
--gradient-bg: linear-gradient(135deg, #222831 0%, #342E2F 100%);   /* dark */
--gradient-bg: linear-gradient(135deg, #EEEEEE 0%, #EFE8E3 100%);   /* light */
```

**Use for:** hero/vault header backdrop, empty-state backdrops.
**Do not use for:** body text areas, form fields, cards.

### Accent gradient ("ember shimmer")

```css
--gradient-accent: linear-gradient(to right, #FD7014 0%, #FF8C29 100%);   /* dark */
--gradient-accent: linear-gradient(to right, #A4490D 0%, #D95F0E 100%);   /* light */
```

**Use for:** shield-armed indicator bar, verified states, premium badges.
**Do not use for:** body text backgrounds, money-CTA buttons (keep money CTAs solid `bg-primary`).

Only one of the two gradients per screen.

## Tone and voice

### Words to use

Direct, specific, number-forward, factual. Prefer verbs over adjectives, nouns over metaphors. Say what an action does, not what it feels like. Name the chain state precisely: "reverted", "confirmed", "armed", "blocked", "expired". Security copy states consequences plainly: what was attempted, what was blocked, what the user can do next.

### Words to avoid

Hype words (revolutionary, game-changing, unleash, supercharge), emojis, exclamation marks, overpromising. "Unlock" is banned. Never "simply", "just", "easy" — they describe effort instead of outcome. Never "demo/fake/mock" in user-facing copy — the product has a zero-simulation mandate; failures show real errors with recovery actions.

### Voice example

> "Blocked. An agent tried to swap 0.15 SOL for a mintable token. Policy cap exceeded. Tap to review the failed transaction on Explorer."

## Usage dos and don'ts

**Do:**

- Use uniwind tokens (`bg-background`, `text-foreground`, `bg-primary`, `text-danger`) everywhere. Never hardcode hex in components — fix the token in `src/global.css` once.
- Keep the 4px spacing grid (`gap-2`, `p-4`, `px-6`); radius scale: cards `rounded-xl` (12px), pills `rounded-full`, buttons `rounded-lg` (8px).
- Use `font-display` only for titles/brand; `font-body`/`font-mono` for everything readable.
- Set `fontVariant: ['tabular-nums']` on every price, balance, %, and countdown.
- Spend ember on intent: one primary ember action per view; secondary surfaces stay slate.
- Test every component in both themes (`useUniwind` / device appearance).
- Fire distinct haptics on hardware events (spec §5A): light impact on slider snaps, success notification on tx confirmation, urgent error double-pulse on `COSIGN_REQUIRED`.
- Show skeletons matched to final layout while real CoinGecko/RPC data loads — never layout pop-in.

**Don't:**

- Hardcode colors (`#393E46`, `rgb(...)`) in component files — fix the token in `src/global.css` once.
- Put body text on `--gradient-accent`; gradients fight text contrast.
- Use ember as large background fills or behind body copy — it's an accent, not a surface.
- Animate gradients on hover/press.
- Mix more than one gradient per screen.
- Use Caesar Dressing for numbers, addresses, or anything data-dense.

## How the rest of the toolchain uses this file

- `frontend-design-guidelines` reads this file at the top of its workflow and uses the palette + typography for every generated component.
- Re-themes should back up first (`cp brand.md brand.md.bak`, `cp src/global.css src/global.css.bak`).
- PRs adding components should visually match this file — reviewers reference it.

---

_Last updated: 2026-12-14. Palette: Ember Slate (user seeds #222831 #393E46 #FD7014 #EEEEEE) · Typography: Inter + JetBrains Mono · Gradients: enabled (restrained)._
