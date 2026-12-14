# Brand — AEGIS

Non-custodial, hardware-enclave (`secp256r1`) transaction firewall for Solana wallets and autonomous AI trading agents, dynamically gated by live CoinGecko Analyst data.

_Palette: Titanium Cobalt (Hardware Security × Stripe / Coinbase Prime). Typography: Space Grotesk + Plus Jakarta Sans + JetBrains Mono._

## Palette — Titanium Cobalt

**Vibe:** calm, machined institutional hardware-security — cool anodized titanium surfaces, razor-thin steel hairlines, crisp cobalt blue for primary intent, and ice-cyan strictly for `secp256r1` biometric enclave events.
**Category:** defi / hardware security · **Mood:** engineered + calm, mobile-first, dark-native
**Seeds:** `#090B0E` titanium canvas · `#11141A` machined slate · `#232934` steel hairline · `#2563EB` cobalt CTA · `#22D3EE` ice-cyan hardware signal

### Color roles

| Color | Role | Rule |
|---|---|---|
| `#090B0E` titanium | Canvas (dark) | Primary canvas; calm anodized depth |
| `#11141A` slate | Card surface | Elevated containers above canvas |
| `#171B22` recessed | Muted / input | Inset stat blocks, inputs, and nested rows |
| `#232934` steel | Hairline border | Subtle 1px separation without visual noise |
| `#2563EB` cobalt | CTA fill (`primary-strong`) | Primary actions only — paired with `#FFFFFF` label (5.17:1 AA) |
| `#60A5FA` sky cobalt | Accent text (`primary`, `ring`) | Active tab, links, focus ring (7.75:1 on `#090B0E`) |
| `#22D3EE` ice-cyan | Hardware (`hardware`) | Reserved exclusively for `secp256r1` biometric enclave events |

Semantic states: Safe `#34D399` (`#059669` light) · Warning `#FBBF24` (`#B45309` light) · Blocked/Danger `#F87171` (`#DC2626` light).

### Tokens (`src/global.css` via uniwind `@layer theme` / `@variant`)

**Dark mode (hero):**

```css
--color-background: #090B0E;
--color-card: #11141A;
--color-popover: #151921;
--color-muted: #171B22;
--color-secondary: #1B2029;
--color-accent: #1E2533;
--color-input: #171B22;
--color-border: #232934;
--color-foreground: #F3F5F8;
--color-muted-foreground: #8E98A8;
--color-primary: #60A5FA;
--color-primary-foreground: #090B0E;
--color-primary-strong: #2563EB;
--color-cta-foreground: #FFFFFF;
--color-ring: #60A5FA;
--color-success: #34D399;
--color-warning: #FBBF24;
--color-danger: #F87171;
--color-destructive: #DC2626;
--color-glow: #152033;
--color-accent-b: #22D3EE;
--color-hardware: #22D3EE;
```

**Light mode:**

```css
--color-background: #F8FAFC;
--color-card: #FFFFFF;
--color-popover: #FFFFFF;
--color-muted: #F1F5F9;
--color-secondary: #EFF4FB;
--color-accent: #E2E8F0;
--color-input: #FFFFFF;
--color-border: #CBD5E1;
--color-foreground: #0F172A;
--color-muted-foreground: #475569;
--color-primary: #1D4ED8;
--color-primary-foreground: #FFFFFF;
--color-primary-strong: #2563EB;
--color-cta-foreground: #FFFFFF;
--color-ring: #1D4ED8;
--color-success: #059669;
--color-warning: #B45309;
--color-danger: #DC2626;
--color-destructive: #DC2626;
--color-glow: #E8F0FE;
--color-accent-b: #0891B2;
--color-hardware: #0891B2;
```

## Typography — Space Grotesk + Plus Jakarta Sans + JetBrains Mono

- **Display / Screen Titles:** Space Grotesk 600 / 700 (`font-display`, `font-display-semibold`), `tracking-tight` — sharp engineered geometric personality
- **Body / UI:** Plus Jakarta Sans 400 / 500 / 600 (`font-body`, `font-medium`, `font-semibold`) — ultra-clean consumer legibility
- **Data (balances, prices, hashes, signatures):** JetBrains Mono 400 / 500 (`font-mono`, `font-mono-medium`) with `fontVariant: ['tabular-nums']`

Bundled locally in the APK via `@expo-google-fonts/space-grotesk`, `@expo-google-fonts/plus-jakarta-sans`, and `@expo-google-fonts/jetbrains-mono`.

## Logo

`AegisLogo` (`src/components/brand/aegis-logo.tsx`): a sharp geometric **Shield-A Crest** — cobalt A-chevron peak (`#93C5FD → #2563EB → #1D4ED8`), machined deep-cobalt shield cradle (`#1E40AF → #172554`), and ice-cyan diamond biometric ward core (`#ECFEFF → #22D3EE`) over a subtle `#152033` radial depth halo on `#090B0E` (`AegisMark`, pure filled-polygon SVG) beside `AEGIS` set in Space Grotesk bold with wide tracking. The identical geometry ships as `assets/images/icon.svg`, `icon.png`, `adaptive-foreground.png`, `splash-icon.png`, MWA `/identity-icon.png`, and Android widget vector `ic_aegis_mark.xml`.

## Gradients

- **Hero Ambient Glow:** `linear-gradient(180deg, #152033 0%, #11141A 100%)` on Vault Hero (`#152033 → #090B0E` on Welcome).
- **Hardware / Verified Accent:** `linear-gradient(135deg, #2563EB 0%, #22D3EE 100%)` reserved for the logo crest and biometric accents.

## Tone and voice

Direct, specific, number-forward, factual. Name chain states precisely: "reverted", "confirmed", "armed", "blocked", "expired". Zero hype words, zero emojis, zero simulated placeholders.
