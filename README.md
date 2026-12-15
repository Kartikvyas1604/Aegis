<div align="center">
  <img src="assets/images/icon.png" alt="AEGIS Shield-A Crest Logo" width="128" height="128" />
  <h1>AEGIS</h1>
  <p>
    <strong>Non-custodial, hardware-enclave (<code>secp256r1</code>) transaction firewall for Solana wallets and autonomous AI trading agents — dynamically gated by live CoinGecko Analyst intelligence.</strong>
  </p>
  <p>
    <a href="LICENSE.md"><img src="https://img.shields.io/badge/License-Apache_2.0-2563EB?style=flat-square" alt="License: Apache 2.0" /></a>
    <img src="https://img.shields.io/badge/Solana-Devnet_SBPF_v3-090B0E?style=flat-square&logo=solana&logoColor=22D3EE" alt="Solana Devnet SBPF v3" />
    <img src="https://img.shields.io/badge/Security-Secp256r1_Hardware_Enclave-22D3EE?style=flat-square" alt="Secp256r1 Hardware Enclave" />
    <img src="https://img.shields.io/badge/Oracle-CoinGecko_Analyst_API-34D399?style=flat-square" alt="CoinGecko Analyst API" />
    <img src="https://img.shields.io/badge/Platform-Android_%2F_Solana_Seeker-1E40AF?style=flat-square" alt="Android / Solana Seeker" />
  </p>
</div>

<p align="center">
  <img src="docs/screenshots/welcome.png" alt="AEGIS Titanium Cobalt Welcome Screen" width="240" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/policy-safe.png" alt="CoinGecko Risk Scanner Passing Policy (BONK)" width="240" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/policy-blocked.png" alt="CoinGecko Risk Scanner Blocked by Policy (Cupsey)" width="240" />
</p>

---

## Judge Guide — Install & Test in 2 Minutes

**Live backend is deployed 24/7 on Railway** — no laptop or local tunnel required:

| Component | URL / Artifact |
|---|---|
| **`aegis-proxy` (CoinGecko oracle + durable SQLite relay)** | https://aegis-proxy-production.up.railway.app/health |
| **Readiness probe (DB + CoinGecko + Solana RPC)** | https://aegis-proxy-production.up.railway.app/ready |
| **Release APK (`xyz.aegis.firewall`, Android 12+)** | [GitHub Releases v1.0.0](https://github.com/Kartikvyas1604/Aegis/releases/tag/v1.0.0) |

```bash
adb install -r aegis-v1.0.0-release.apk
```

1. **Connect Seeker / MWA** — opens your wallet in devnet mode with verified app identity (`aegis-proxy-production.up.railway.app/identity-icon.png`).
2. **Arm & Fund Vault (1 approval)** — batches `initialize_vault` + capped devnet `faucet_airdrop` + `deposit_quote` (`10.00 USDC`) into one MWA transaction, then lands on Vault Home with live CoinGecko USD valuation, hourly hard-cap meter, Deposit/Withdraw sheet, and active policy summary.
   - *Note:* The Solana devnet RPC airdrop faucet is rate-limited; fund devnet SOL once at [faucet.solana.com](https://faucet.solana.com).
3. **Policy & CoinGecko Risk Scanner** — tap 1-click preset chips (`Cupsey (Risky)`, `Safe Demo`, `BONK`, `WIF`, `JUP`) or share any Solana CA from X/Telegram/DexScreener via Android Share-Sheet. Evaluates live CoinGecko metrics against your vault policy and supports 1-tap `Guarded swap · 1.00 USDC (chip co-sign)`.
4. **Activity & Biometric Rescue** — tap *Safe token* for autonomous execution (Explorer proof), then *Risky token* to trigger an onchain firewall revert (`HardwareBiometricRequired`), live WebSocket escalation to `CoSignModal`, and `AndroidKeyStore` `BiometricPrompt` (`secp256r1`) rescue.

### 3-Minute Demo Video Shot List

| Time | Shot |
|---|---|
| 0:00–0:30 | Connect MWA → 1-approval Vault Arming → Vault Home (CoinGecko USD value, hourly cap meter, Deposit/Withdraw) |
| 0:30–1:10 | Policy tab: tap preset chips (`Cupsey (Risky)`, `BONK`, `Safe Demo`) → Pre-trade Firewall Decision banner + CoinGecko OHLCV sparkline + Save Policy Onchain |
| 1:10–1:40 | Activity tab → *Safe token* → autonomous swap settles onchain (`Ed25519SigVerify` + Explorer proof) |
| 1:40–2:20 | Activity tab → *Risky token* → blocked onchain → phone wakes with `CoSignModal` (red flags + countdown + failed tx) → fingerprint (`Secp256r1SigVerify`) rescues trade |
| 2:20–3:00 | Home-screen widget (`↻ Refresh`) + architecture recap (empty-escrow invariant, zero admin keys, owner-only `withdraw_quote`) |

---

## Overview

Autonomous AI trading agents introduce a fundamental custody dilemma: granting an agent unrestricted wallet authority exposes all funds to prompt injection, hallucinated trades, rug pulls, and malicious token contracts, while requiring manual approval for every routine trade destroys autonomy.

**AEGIS** resolves this tension by placing an **unbypassable on-chain firewall** between the agent and your capital. Funds reside inside a non-custodial Solana vault Program Derived Address (PDA) governed by owner-defined risk rules and an **immutable hourly hard cap**. An autonomous agent holds zero custody of vault assets and can only execute swaps within a single atomic transaction validated by Solana native signature precompiles (`Ed25519SigVerify` and `Secp256r1SigVerify`).

> **Zero-Simulation Design:** AEGIS operates with fail-closed semantics throughout the stack. Stale attestations expire after 30 seconds, missing CoinGecko market data returns `503` rather than synthetic defaults, and unauthorized executions are rejected deterministically by the on-chain program.

---

## How CoinGecko API Is Used

AEGIS integrates the **CoinGecko Onchain Analyst API** (`pro-api.coingecko.com`) exclusively inside `aegis-proxy` (the API key never ships in the mobile APK or agent worker):

- **Live Risk Attestations (`aegis-proxy/src/riskEngine.ts`):** Combines `/onchain/simple/networks/solana/token_price/{addresses}`, `/onchain/networks/solana/tokens/{address}/info`, `/onchain/networks/solana/tokens/{address}/pools`, and `/onchain/networks/solana/tokens/{address}/top_holders?holders=10` to compute deepest pool liquidity, top-10 holder concentration (`top10Bps`), `gt_score`, and authority/honeypot flags (`mintable`, `freezable`, `honeypot`), signed into a 94-byte `Ed25519` `RiskAttestation` with a 25s expiry (enforced <= 30s onchain). Missing holder or price data fails closed (`503 COINGECKO_UNAVAILABLE` / `10_000 bps`).
- **OHLCV & Market Intelligence (`TokenIntelCard` + `OhlcvSparkline`):** `/onchain/networks/solana/pools/{pool}/ohlcv/minute` feeds the responsive area-gradient sparkline, 24h price change, and Pre-trade Firewall Decision banner.
- **Vault Valuation, Wallet PnL & Widget (`/api/vault-summary`):** Prices vault quote balances in USD, queries `/onchain/networks/solana/wallets/{address}/pnl` for owner wallet PnL, and drives the Android home-screen widget.
- **Pro WebSocket Stream (`CoingeckoStream`):** Subscribes to `wss://stream.coingecko.com/v1` (`OnchainSimpleTokenPrice`) and forwards `PRICE_UPDATE` frames over `proxySocket` directly into the app's React Query caches.
- **Attribution:** Tappable `"Data powered by CoinGecko API"` attribution (`src/components/ui/attribution.tsx`) appears on Vault Home, Policy Scanner, Activity, CoSignModal, and the Android widget.

---

## How Solana Mobile Is Used

- **Native Android / Seeker App:** Bare React Native 0.88 + Expo SDK 55 (`xyz.aegis.firewall`) compiled with custom Kotlin native modules (`modules/secp256r1`, `modules/widget-config`) — no WebView wrapper.
- **Mobile Wallet Adapter (MWA):** `@wallet-ui/react-native-kit` handles wallet authorization, verified app identity (`/identity-icon.png`), and batched `signAndSendTransactionMessageWithSigners` calls (`deployAndFund`, `deposit_quote`, `withdraw_quote`, `set_policy`, hardware-guarded swaps).
- **Seeker Genesis Token (SGT) Verification:** `use-seeker-check.ts` verifies real Token-2022 SGT group membership (`GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te`) on mainnet using `@solana-mobile/skr-genesis-token`.
- **AndroidKeyStore `secp256r1` + `BiometricPrompt` (`Secp256r1Module.kt`):** Generates a hardware-backed P-256 keypair (StrongBox when available), prompts fingerprint/biometric authentication, normalizes ECDSA signatures to low-S, and passes the 64-byte signature + 33-byte compressed pubkey to Solana's `Secp256r1SigVerify` precompile over the exact 128-byte canonical intent.
- **Android Share-Sheet CA Scanner (`plugins/withShareSheet.js`):** Registers an `ACTION_SEND` (`text/plain`) intent filter on `MainActivity.kt` so sharing any Solana CA or URL from X, Telegram, or DexScreener deep-links straight into `aegis://policy?mint=<CA>`.
- **Native Home-Screen Widget (`AegisWidgetProvider.kt`):** Renders live CoinGecko USD balance, hourly cap meter, blocked attempt count, and a `↻ Refresh` broadcast button.

---

## System Architecture

AEGIS separates execution, risk intelligence, and custody across four isolated trust boundaries so that compromise of any off-chain service cannot drain vault funds.

```mermaid
flowchart TB
    subgraph Mobile["Mobile Enclave & Control Plane (Android / Solana Seeker)"]
        App["AEGIS Native App\n(React Native + MWA + SGT Check)"]
        Enclave["AndroidKeyStore / StrongBox\n(P-256 Hardware Key + BiometricPrompt)"]
        Widget["Home-Screen Widget\n(Live Valuation & Hard-Cap Meter)"]
        App <--> Enclave
        App --> Widget
    end

    subgraph Backend["Risk Oracle & Durable Relay (aegis-proxy)"]
        Proxy["Hono API & WebSocket Relay"]
        Risk["Risk Engine\n(Ed25519 Attestation Signer)"]
        DB[("SQLite State\nChallenges & Audit Trail")]
        CG["CoinGecko Analyst API\n(Price, Pools, Holders, Security)"]
        Proxy --> Risk
        Risk --> CG
        Proxy <--> DB
    end

    subgraph Agent["Untrusted Executor (aegis-agent)"]
        Bot["Autonomous Trading Daemon\n(Zero Vault Custody)"]
    end

    subgraph Solana["Solana Blockchain (SBPF v3)"]
        Precompile["Native Precompiles\nEd25519SigVerify / Secp256r1SigVerify"]
        Vault["aegis_vault Program\n(PDA Custody + Flash-Guard Introspection)"]
        AMM["aegis_devnet_amm\n(Constant-Product SPL Pools)"]
        Vault <--> Precompile
        Vault <--> AMM
    end

    App <-- "MWA Sign & Send\n(Init, Policy, Withdraw, Manual Swap)" --> Vault
    App <-- "REST & Auto-Reconnect WS\n(Risk Intel & Co-Sign Challenges)" --> Proxy
    Bot <-- "Request 94B Attestation &\nEscalate Blocked Intents" --> Proxy
    Bot -- "Submit Atomic Flash-Guard Tx" --> Solana
```

## Atomic Flash-Guard Execution Flow

Every swap—whether autonomous or hardware-rescued—executes inside a single atomic Solana transaction containing four ordered steps:

```mermaid
sequenceDiagram
    autonumber
    participant Agent as Autonomous Agent
    participant Proxy as Risk Oracle (CoinGecko)
    participant Chain as Solana (aegis_vault + AMM)
    participant Phone as Owner Device (Secp256r1 Enclave)

    Agent->>Proxy: Request live RiskAttestation for target mint
    Proxy-->>Agent: 94-byte Ed25519 attestation (25s TTL)
    Agent->>Chain: Submit Tx [Ed25519Verify -> begin_guarded_swap -> AMM swap -> finalize_guarded_swap]

    alt Policy & Hard Cap Satisfied
        Chain-->>Agent: Atomic swap settles into Vault ATA (nonce++)
    else Policy Violation or Hard Cap Exceeded
        Chain--xAgent: Revert (e.g. HardwareBiometricRequired)
        Agent->>Proxy: Escalate 128-byte intent + failed tx proof + CoinGecko red flags
        Proxy->>Phone: WebSocket COSIGN_REQUIRED + 5s SQLite sync
        Phone->>Phone: User reviews risk flags & approves via BiometricPrompt (P-256)
        Phone->>Proxy: Submit 64-byte low-S Secp256r1 signature + 33-byte pubkey
        Proxy-->>Agent: Broadcast COSIGN_SIGNED
        Agent->>Chain: Rebuild Tx [Secp256r1Verify -> begin_guarded_swap -> AMM swap -> finalize_guarded_swap]
        Chain-->>Phone: Rescue swap settles & hard-cap meter updates
    end
```

---

## Critical On-Chain Security & Wire Contracts

### 1. Atomic Anti-Theft Introspection & Balance-Delta Invariant

In `begin_guarded_swap`, `aegis_vault` inspects the `instructions` sysvar to prove `finalize_guarded_swap` is scheduled later in the exact same transaction, requires the executor escrow to start empty, and verifies either the oracle `Ed25519` attestation or the owner's `Secp256r1` signature. `finalize_guarded_swap` enforces the destination ATA gain (`>= min_out`) and zero-remainder escrow invariant:

```rust
assert_finalize_ix_present(
    &ctx.accounts.instructions_sysvar,
    ctx.program_id,
    &vault.key(),
)?;
require!(ctx.accounts.executor_quote_ata.amount == 0, AegisError::EscrowNotEmpty);
```

### 2. Fail-Closed CoinGecko Policy & Hard-Cap Enforcement

`MODE_AUTONOMOUS` enforces a 30-second attestation ceiling (`ATTESTATION_MAX_AGE_SECS = 30`), CoinGecko security flags (`honeypot`, `mintable`, `freezable`), minimum pool liquidity, maximum top-10 holder concentration, and the immutable rolling hourly hard cap (`HardwareBiometricRequired` on exceed).

### 3. Canonical Cryptographic Wire Schemas

- **94-Byte `RiskAttestation` (`Ed25519` Oracle):** `vault_pubkey (32 B)` | `token_mint (32 B)` | `quote_price_usd_e6 (8 B LE)` | `pool_liquidity_usd_e6 (8 B LE)` | `top10_bps (2 B LE)` | `risk_flags (1 B)` | `expires_at_ts (8 B LE)` | `reserved (3 B)`
- **128-Byte Canonical Co-Sign Intent (`AndroidKeyStore` `Secp256r1`):** `vault (32 B)` | `target_mint (32 B)` | `quote_mint (32 B)` | `amount_in (8 B LE)` | `min_out (8 B LE)` | `nonce (8 B LE)` | `expires_at_ts (8 B LE)`

---

## Setup & Local Development

### Prerequisites
- Node.js `>= 20.18` + `pnpm`
- JDK 17 + Android SDK (for building the Android APK)
- Rust + Solana CLI (`>= Agave 4.4` for SBPF v3 devnet deploys) + Anchor CLI (for `anchor:test`)

### Quick Local Setup

```bash
# 1. Install dependencies, check toolchain, generate oracle keypair, and copy .env templates
make setup

# 2. Add your CoinGecko Analyst API key in aegis-proxy/.env (never committed)
#    COINGECKO_API_KEY=CG-...
#    Ensure .env, aegis-proxy/.env, and aegis-agent/.env match your devnet/localnet setup.

# 3. Run typechecks, unit tests, lint, and secret scan
pnpm tsc --noEmit
pnpm --filter aegis-proxy typecheck
pnpm --filter aegis-agent typecheck
pnpm test
pnpm lint:check
make scan-secrets

# 4. Run Anchor adversarial test suite (10/10 tests)
pnpm anchor:test

# 5. Boot proxy + agent + adb reverse for Android emulator testing
make judge
pnpm android
```

> **Push Note:** `aegis-proxy` provides server-side FCM/Expo push dispatch via `POST /api/devices`; the Android app currently receives co-sign challenges over the auto-reconnecting WebSocket relay + 5s durable SQLite polling.

---

## Live Deployment & Verification (Solana Devnet)

| Component | Identifier / Endpoint |
|---|---|
| **`aegis_vault` Program** | `3SbwCGSpQCBDMMcDi7iQNb3ET3uh7eZhb4pv62w76X5t` |
| **`aegis_devnet_amm` Program** | `DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe` |
| **Demo Vault PDA** | `65Kv9PGDdd4yuNmUARVsUpaJq6qSY3q4pPLPixD7aZKG` |
| **Safe Quote Mint (6 dec)** | `AFXi5YNE4vcWrkpRJDbG5VbRVDMNwEsBg6WKZQmMQKZ5` |
| **Risky Target Mint (9 dec)** | `7BDxo5d2Lp8ydLKAq4vGod8ALoThtr3kBfU7sKjNvcdU` |
| **Safe Target Mint (WIF proxy)** | `7QL8z3Z1Snno4hMaKX9KqCdraDestvtk3dJik9PZdGXX` |
| **Production Proxy Health** | [aegis-proxy-production.up.railway.app/health](https://aegis-proxy-production.up.railway.app/health) |
| **Android Release APK** | [GitHub Releases v1.0.0](https://github.com/Kartikvyas1604/Aegis/releases/tag/v1.0.0) |
| **Verified Autonomous Swap** | [Solana Explorer (Devnet)](https://explorer.solana.com/tx/2PpVg8YKHcdgKw1GsSUMqVQ96wEvZ86aJrbC8wrK3ycUyepaXTAajyY9dn3drtjs6SX1BkBrN6sVn3NDzRSMJGq2?cluster=devnet) |
| **Verified Hardware Rescue** | [Solana Explorer (Devnet)](https://explorer.solana.com/tx/7kZz8daxrFtxmy4pG7krSEPBfEK8w3KjPvh9Sxo3drMmXGJ42dQBazDR1WCVxKXP7GzTNnPYy3xzo4vxLMctwCA?cluster=devnet) |

---

## Security & Trust Model

| Threat Vector | Mitigation |
|---|---|
| **Malicious or Compromised Agent** | Agent holds zero custody of vault ATAs. Every trade is constrained by `min_out` balance-delta checks and zero-remainder escrow assertions. |
| **Compromised Risk Oracle** | Oracle cannot modify policy thresholds or exceed the immutable hourly hard cap. Attestations expire after 30 seconds and bind exact vault + target mint keys. |
| **Replay Attacks** | Every vault tracks a monotonic `nonce` checked in `begin_guarded_swap` and incremented in `finalize_guarded_swap`; previously signed intents revert immediately. |
| **Signature Laundering** | Introspection enforces `num_signatures == 1` and verifies that signature, public key, and message offsets reside strictly inside the precompile instruction (`u16::MAX` or self index). |
| **API / Data Outages** | Missing `COINGECKO_API_KEY`, upstream rate limits, or missing holder distributions fail closed (`503` or maximum risk score `10_000 bps`), blocking autonomous execution. |
| **Administrative Rug Pull** | No `admin_withdraw` or backdoor instruction exists on-chain; funds only exit to the verified MWA `owner` via `withdraw_quote`. |

---

## Contributing & License

Contributions are welcome across the on-chain programs, mobile hardware-enclave bridges, risk engine, and adversarial test suite. Please review [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

AEGIS is released under the **Apache License, Version 2.0**. See [LICENSE.md](LICENSE.md) (and [LICENSE](LICENSE)) for full legal terms.

---

<p align="center">
  <sub>Market intelligence powered by the CoinGecko Analyst API · Built natively for Solana Mobile &amp; Seeker.</sub>
</p>
