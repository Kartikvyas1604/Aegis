# AEGIS

Non-custodial, hardware-enclave (`secp256r1`) **transaction firewall** for Solana wallets and autonomous AI trading agents — dynamically gated by **CoinGecko Analyst API** live market, liquidity, holder and token-security data.

> Target event: Long Tail — Seeker Mobile Apps with CoinGecko Data. Product spec: `agent/AGENTS.md` (v2.1).

## What this repository is (frontend phase)

This repo currently contains the **AEGIS mobile app** (native Android via React Native/Expo — `npx solana-mobile@latest` scaffold) with the full product UI/UX layer:

| Surface | What it does |
|---|---|
| **Vault home (`/`)** | Glow hero card with live vault status (not-linked → not-initialized → armed), CoinGecko-priced USD value, hourly hard-cap meter, wallet balance, Seeker SGT hardware badge |
| **Onboarding (`/onboarding`)** | 3-step stepper: Connect MWA → Seeker SGT hardware check → Deploy & fund vault — with real faucet/airdrop recovery for zero-SOL wallets |
| **Policy (`/policy`)** | Three guardrail sliders + mint/freeze block toggles with a sticky "Save Policy Onchain" CTA, and the CoinGecko risk scanner (paste any CA → live price, OHLCV sparkline, liquidity, top-10 concentration, GT score, authority pills) |
| **Activity (`/activity`)** | Live agent feed (green = safe swap, red = blocked attack, violet = hardware co-sign) with one-tap Explorer proofs, plus **Trigger Live Agent Trade** |
| **CoSign overlay** | Full-screen biometric hardware approval: what the bot tried (real failed tx link), why Solana blocked it (live CoinGecko flags), live expiry countdown, violet `secp256r1` co-sign vs reject |

### Zero-simulation guarantee

Every screen renders **real state only**: real RPC reads, real MWA signing, real proxy HTTP/WS calls, real decoded errors with 1-tap recovery (faucet deep links, retry). There are no fake balances, no `setTimeout` confirmations, no mock hashes. Where a downstream piece is pending (GATE 2 vault program IDL, GATE 4 `Secp256r1Module.kt`), the UI states exactly that and fails closed.

## Run it

```sh
pnpm install
cp .env.example .env       # EXPO_PUBLIC_PROXY_URL, EXPO_PUBLIC_SOLANA_RPC, program ids
pnpm dev                   # expo start --dev-client
pnpm android               # build + run on Android emulator (Fake Wallet works)
```

| Env (aegis-app/.env) | Purpose |
|---|---|
| `EXPO_PUBLIC_PROXY_URL` | Base URL of the running `aegis-proxy` (risk data + co-sign relay) |
| `EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID` | Deployed `aegis_vault` program (GATE 2) — binds the vault PDA everywhere |
| `EXPO_PUBLIC_QUOTE_MINT` | Vault quote mint on devnet (unset = native SOL) |
| `EXPO_PUBLIC_SEEKER_SGT_MINT` | Seeker Genesis Token mint for the hardware badge check |

**The CoinGecko API key never lives in the app** — it stays in `aegis-proxy/.env` only (repo rule 2).

## Architecture

```
src/
├── api/            proxyClient.ts (typed REST + auto-reconnecting WS), types.ts (shared DTOs)
├── theme/          tokens.ts (severity system, haptics map, springs)
├── utils/          format.ts (crypto number spec), decode-error.ts, css-color.ts
├── components/     ui/ primitives, RiskBadge, OhlcvSparkline, TxProofCard, CoSignModal, AppShell
├── features/       wallet · vault · policy · activity · cosign · seeker · onboarding (data-access pattern)
└── app/            expo-router routes + root providers
```

- **Design system:** `brand.md` (Chromium palette, Caesar Dressing + Xanh Mono, WCAG AA verified) → `src/global.css` uniwind theme variables. Colors are single-sourced; components use `bg-background`-style tokens only.
- **Numbers:** `src/utils/format.ts` implements the crypto display spec — dynamic decimals from token price, zero-subscript micro values (`0.0₄58`) with expanded accessibility labels, K/M/B/T, tiny markers, no scientific notation, tabular numerals everywhere.
- **State:** TanStack Query for every data source; optimistic nothing — money UIs stay strictly real.

## Quality gates

```sh
pnpm tsc --noEmit   # strict TypeScript, zero any
pnpm test           # vitest — 18 number-formatting spec cases
pnpm lint:check     # expo lint (react-compiler + a11y rules)
```

## Roadmap (spec gates)

- **GATE 2** — Anchor `aegis_vault` + `aegis_devnet_amm` programs & adversarial tests → set `EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID`, codegen binds the UI automatically
- **GATE 4** — `Secp256r1Module.kt` (AndroidKeyStore P-256) → hardware co-sign button goes live end-to-end
- **GATE 5** — `aegis-proxy` + `aegis-agent` → the relay, live CoinGecko attestations and the agent loop

## How CoinGecko API is used

Live token price, 24h change, OHLCV sparkline candles, pool liquidity, top-10 holder concentration, GT score, mint/freeze authority + honeypot flags — surfaced in the Token Intelligence card, the vault USD value and every co-sign decision. Attestations older than 30 seconds fail closed. Attribution ("Data powered by CoinGecko API") is rendered on every data-bearing screen.
