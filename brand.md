# Brand — AEGIS

Non-custodial, hardware-enclave (`secp256r1`) transaction firewall for Solana wallets and autonomous AI trading agents, dynamically gated by live CoinGecko Analyst data.

_Palette re-specified by the user on 2026-12-14 (Void Violet). Typography from the 2026-12-09 brand pass. Update via re-running `brand-design` or editing this file + `src/global.css` together._

## Palette — Void Violet

**Vibe:** premium consumer wallet-security — Phantom-style restraint; violet spent only on intent.
**Category:** defi / security · **Mood:** serious + technical, mobile-first, dark-native
**Seeds (user-specified):** `#000000` void · `#3E065F` deep · `#700B97` mid · `#8E05C2` bright

Direction (design-taste): *Soft Consumer structure × Warm-Monochrome restraint, dark-native, with a violet gradient signature* (Gradient Trust principle — the gradient is THE brand element, used strategically, never scattered). Pure `#000000` is a **deliberate, user-specified brand token**; every other surface is a low-weight blend of the seeds so elevation is felt, not saturated.

### Color roles (the logic)

| Color | Role | Rule |
|---|---|---|
| `#000000` void | Canvas (dark) | The hero canvas; all surfaces are near-black violet blends above it |
| `#3E065F` deep | Elevation tint + halo | Cards/popovers are ≤22% blends of it; the logo halo; never a full fill |
| `#700B97` mid | Gradient anchor, pressed states | Bottom stop of the brand gradient; never used as text |
| `#8E05C2` bright | CTA fill (`primary-strong`) + brand gradient top | Buttons/CTAs only — always with a white label (7.1:1); never body-text |
| `#A855F7` (derived) | Accent text: `primary`, `ring`, links, active tab | 5.3:1 on void — the only violet allowed as small text |

Semantic states tuned per canvas: success `#4ADE80`/`#15803D`, warning `#FBBF24`/`#A16207`, danger `#F87171`/`#C0292F`, destructive solid `#DC2626`/`#C62828` (white labels). Hardware `secp256r1` events use the bright violet family (`#C084FC`/`#8E05C2`) — inside the brand now, distinguished by tone.

### Seeds

| Role | Dark (hero mode) | Light |
|---|---|---|
| background | `#000000` | `#F7F4FC` |
| card (elevated) | `#0A010F` (void×deep 16%) | `#FFFFFF` |
| primary (accent text) | `#A855F7` | `#7A0AA8` |
| primary-strong (CTA fill) | `#8E05C2` | `#8E05C2` |
| foreground | `#F5F2FA` | `#1B1024` |

### Tokens (applied to `src/global.css` via uniwind `@layer theme` / `@variant`)

Utilities are generated straight from the variables: `bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-primary-strong`, `text-primary`, `text-success`, `text-danger`, `ring-ring`, etc.

**Dark mode (hero):**

```css
--color-background: #000000;
--color-card: #0A010F;
--color-popover: #0E0115;
--color-muted: #06010A;
--color-secondary: #120218;
--color-accent: #17011F;
--color-input: #07010B;
--color-border: #261835;
--color-foreground: #F5F2FA;
--color-muted-foreground: #9B8FAD;
--color-primary: #A855F7;
--color-primary-foreground: #0D0013;
--color-primary-strong: #8E05C2;
--color-cta-foreground: #FFFFFF;
--color-ring: #A855F7;
--color-success: #4ADE80;
--color-warning: #FBBF24;
--color-danger: #F87171;
--color-destructive: #DC2626;
--color-hardware: #C084FC;
```

**Light mode:**

```css
--color-background: #F7F4FC;
--color-card: #FFFFFF;
--color-popover: #FFFFFF;
--color-muted: #EDE8F5;
--color-secondary: #F1EAF9;
--color-accent: #EBDCF6;
--color-input: #FFFFFF;
--color-border: #C4BDD1;
--color-foreground: #1B1024;
--color-muted-foreground: #5D5470;
--color-primary: #7A0AA8;
--color-primary-foreground: #FFFFFF;
--color-primary-strong: #8E05C2;
--color-ring: #7A0AA8;
--color-success: #15803D;
--color-warning: #A16207;
--color-danger: #C0292F;
--color-destructive: #C62828;
--color-hardware: #8E05C2;
```

### Contrast check (WCAG AA verified)

| Pair | Dark | Light |
|---|---|---|
| foreground / background | 18.96:1 ✓ | 16.84:1 ✓ |
| muted-foreground / background | 6.93:1 ✓ | 6.50:1 ✓ |
| primary / background | 5.31:1 ✓ | 7.92:1 ✓ |
| primary-foreground / primary-strong (CTA label) | 7.14:1 ✓ (white on #8E05C2) | 7.12:1 ✓ |
| border / background | 1.74:1 ✓ | 1.67:1 ✓ |
| success / warning / danger on background | all ≥4.5:1 ✓ | all ≥4.5:1 ✓ |

## Typography — Inter + JetBrains Mono (professional pass, 2026-12-14)

- **Display (screen titles):** Inter 700 (`font-display`) — clean geometric authority, tracking-tight
- **Body / UI:** Inter 400 (`font-body`), emphasis Inter 500/600 (`font-medium`/`font-semibold`)
- **Data (balances, prices, addresses, signatures):** JetBrains Mono 400 (`font-mono`) — tabular by nature

The earlier decorative pairing (Caesar Dressing + Xanh Mono) was retired at the user's direction — its metrics caused cramped/overlapping text on device and didn't read as professional for a security product. Wired via `@expo-google-fonts/inter` + `@expo-google-fonts/jetbrains-mono` + `expo-font` in `src/app/_layout.tsx` (bundled in the APK — no runtime fetch, no FOUT). CSS variables: `--font-display`, `--font-body`, `--font-medium`, `--font-semibold`, `--font-bold`, `--font-mono`, `--font-mono-medium` in `@theme`.

**Numeric discipline (critical):** JetBrains Mono is monospaced, so every number is naturally tabular. Still set `fontVariant: ['tabular-nums']` (spec §5A) on all live-updating values. Inter is never used for data-dense numerals; JetBrains Mono is never used for long body copy.

### Logo

The wordmark is now a designed lockup — `AegisLogo` (`src/components/brand/aegis-logo.tsx`): a sharp **Shield-A Crest** (pointed A-chevron peak, lower shield cradle, and floating diamond ward core in filled polygons) over a deep-violet halo on the void-black rounded square (`AegisMark`, pure SVG, fixed brand colors identical in both themes) beside "AEGIS" set in Inter bold with wide tracking. The same geometry ships as the app icon (`assets/images/icon.svg` → `icon.png`), Android adaptive foreground (`adaptive-foreground.png`), Android splash screen (`splash-icon.png`), MWA identity icon (`/identity-icon.png`), and the home-screen widget vector (`ic_aegis_mark.xml`). Don't re-typeset the wordmark in other fonts — use the lockup component.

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

## Gradients (the violet signature — Gradient Trust principle)

The gradient is THE brand element, used strategically — never scattered. Two gradients only. On native, render with `expo-linear-gradient` using the stop colors `--color-glow` and `--color-accent-b`; on web the strings in `@theme static` apply directly.

### Background gradient (ambient — "void glow")

```css
--gradient-bg: linear-gradient(180deg, #1C032B 0%, #000000 55%);   /* dark */
--gradient-bg: linear-gradient(180deg, #EFE7F8 0%, #F7F4FC 55%);   /* light */
```

**Use for:** the vault hero backdrop only.
**Do not use for:** body text areas, form fields, cards, other screens.

### Accent gradient ("violet shimmer")

```css
--gradient-accent: linear-gradient(135deg, #8E05C2 0%, #C084FC 100%);   /* dark */
--gradient-accent: linear-gradient(135deg, #8E05C2 0%, #9D2FD9 100%);   /* light */
```

**Use for:** shield-armed indicator, verified states, the logo mark itself.
**Do not use for:** CTA buttons (solid `bg-primary-strong`), body text backgrounds.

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
- Spend violet on intent: one primary CTA per view; secondary surfaces stay near-black.
- Test every component in both themes (`useUniwind` / device appearance).
- Fire distinct haptics on hardware events (spec §5A): light impact on slider snaps, success notification on tx confirmation, urgent error double-pulse on `COSIGN_REQUIRED`.
- Show skeletons matched to final layout while real CoinGecko/RPC data loads — never layout pop-in.

**Don't:**

- Hardcode colors (`#393E46`, `rgb(...)`) in component files — fix the token in `src/global.css` once.
- Put body text on `--gradient-accent`; gradients fight text contrast.
- Use bright violet as large background fills or behind body copy — it's an accent, not a surface.
- Animate gradients on hover/press.
- Mix more than one gradient per screen.
- Use Caesar Dressing for numbers, addresses, or anything data-dense.

## How the rest of the toolchain uses this file

- `frontend-design-guidelines` reads this file at the top of its workflow and uses the palette + typography for every generated component.
- Re-themes should back up first (`cp brand.md brand.md.bak`, `cp src/global.css src/global.css.bak`).
- PRs adding components should visually match this file — reviewers reference it.

---

_Last updated: 2026-12-14. Palette: Void Violet (user seeds #000000 #3E065F #700B97 #8E05C2) · Typography: Inter + JetBrains Mono · Gradients: enabled (restrained)._
