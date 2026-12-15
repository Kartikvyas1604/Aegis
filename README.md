<div align="center">
  <img src="assets/images/icon.png" alt="AEGIS Shield-A Crest Logo" width="128" height="128" />
  <h1>AEGIS</h1>
  <p>
    <strong>Non-custodial, hardware-enclave (<code>secp256r1</code>) transaction firewall for Solana wallets and autonomous trading agents, gated by live CoinGecko Analyst data.</strong>
  </p>
  <p>
    <a href="LICENSE.md"><img src="https://img.shields.io/badge/License-Apache_2.0-2563EB?style=flat-square" alt="License: Apache 2.0" /></a>
    <img src="https://img.shields.io/badge/Solana-Devnet_SBPF_v3-090B0E?style=flat-square&logo=solana&logoColor=22D3EE" alt="Solana Devnet SBPF v3" />
    <img src="https://img.shields.io/badge/Security-Secp256r1_Hardware_Enclave-22D3EE?style=flat-square" alt="Secp256r1 Hardware Enclave" />
    <img src="https://img.shields.io/badge/Oracle-CoinGecko_Analyst_API-34D399?style=flat-square" alt="CoinGecko Analyst API" />
    <img src="https://img.shields.io/badge/Platform-Android_%2F_Solana_Seeker-1E40AF?style=flat-square" alt="Android / Solana Seeker" />
  </p>
  <p>
    <a href="#overview">Overview</a> ·
    <a href="#problem-and-solution">Problem &amp; Solution</a> ·
    <a href="#judge-guide">Judge Guide</a> ·
    <a href="#coingecko-api-integration">CoinGecko API</a> ·
    <a href="#solana-mobile-integration">Solana Mobile</a> ·
    <a href="#system-architecture">Architecture</a> ·
    <a href="#atomic-flash-guard-execution-flow">Execution Flow</a> ·
    <a href="#on-chain-security-and-wire-contracts">Security Contracts</a> ·
    <a href="#local-setup">Local Setup</a> ·
    <a href="#live-deployment">Live Deployment</a> ·
    <a href="#security-model">Trust Model</a> ·
    <a href="#contributing-and-license">License</a>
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

## Overview

AEGIS is a non-custodial transaction firewall built for Solana wallets and autonomous AI trading agents. Instead of handing an agent direct custody of a hot wallet, funds remain locked inside an on-chain vault Program Derived Address (`aegis_vault`) governed by owner-defined risk thresholds and an immutable hourly spend cap.

Routine trades that pass live CoinGecko Analyst market checks execute autonomously via short-lived `Ed25519` attestations. Trades that violate policy rules or exceed the hourly cap revert on-chain and escalate to the owner's mobile device for hardware-backed `secp256r1` biometric approval.

> **Fail-closed design:** Stale attestations expire after 30 seconds, missing CoinGecko market data returns `503` instead of synthetic defaults, and out-of-policy transactions revert deterministically on-chain.

---

## Problem and Solution

### The Problem

1. **Unbounded agent custody:** Giving an autonomous trading agent direct access to a wallet private key exposes the entire balance to prompt injection, hallucinated parameters, or key leakage. A single bad transaction can drain all funds.
2. **Bypassable off-chain guardrails:** Spending limits and token filters enforced only inside an agent loop or backend API provide no guarantee if the executor is compromised or sends transactions directly to RPC.
3. **Token and liquidity rug vectors:** Automated agents trading on-chain pools frequently encounter tokens with active mint or freeze authorities, concentrated insider holdings, honeypot mechanics, or shallow liquidity pools.
4. **Friction vs. autonomy trade-off:** Requiring manual wallet signatures for every trade breaks autonomous execution, whereas blind auto-signing eliminates human oversight on high-risk actions.

### How AEGIS Solves It

| Challenge | AEGIS Mechanism | Enforcement Layer |
|---|---|---|
| Agent draining wallet funds | Capital is stored in vault-owned ATAs controlled by the `aegis_vault` PDA. The agent has zero custody, and only the MWA owner can call `withdraw_quote`. | On-chain (`aegis_vault`) |
| Executor skimming swap funds | Every swap runs in a 4-instruction atomic transaction verified via the `instructions` sysvar. `finalize_guarded_swap` reverts if output is under `min_out` or if 1 base unit remains in escrow. | On-chain (`instructions` sysvar) |
| Trading risky or illiquid tokens | `aegis-proxy` fetches live CoinGecko Analyst price, pool liquidity, top-10 holder share, and security flags, signing a 94-byte `Ed25519` attestation verified by `Ed25519SigVerify`. | Proxy Oracle + On-chain Precompile |
| Compromised oracle exceeding limits | The vault enforces an immutable rolling 3,600-second hard cap set at initialization. Neither the agent nor the oracle can raise or bypass it. | On-chain (`AegisVault` state) |
| High-risk or over-cap overrides | Blocked trades revert with `HardwareBiometricRequired` and escalate over WebSocket to `CoSignModal`, where `AndroidKeyStore` (`secp256r1`) signs the exact 128-byte trade intent for `Secp256r1SigVerify`. | Android Enclave + On-chain Precompile |

---

## Judge Guide

The production backend runs 24/7 on Railway, so no local server or tunnel is needed:

| Component | URL / Artifact |
|---|---|
| `aegis-proxy` (CoinGecko oracle and SQLite relay) | https://aegis-proxy-production.up.railway.app/health |
| Readiness probe (DB, CoinGecko, Solana RPC) | https://aegis-proxy-production.up.railway.app/ready |
| Release APK (`xyz.aegis.firewall`, Android 12+) | [GitHub Releases v1.0.0](https://github.com/Kartikvyas1604/Aegis/releases/tag/v1.0.0) |

```bash
adb install -r aegis-v1.0.0-release.apk
```

1. **Connect Seeker / MWA:** Opens your wallet in devnet mode with verified app identity (`aegis-proxy-production.up.railway.app/identity-icon.png`).
2. **Arm and Fund Vault (1 approval):** Batches `initialize_vault`, capped devnet `faucet_airdrop`, and `deposit_quote` (`10.00 USDC`) into one MWA transaction. Vault Home displays live CoinGecko USD valuation, the hourly hard-cap meter, Deposit/Withdraw controls, and the active policy summary. Because the Solana devnet RPC airdrop faucet is rate-limited, fund devnet SOL once at [faucet.solana.com](https://faucet.solana.com).
3. **Policy and CoinGecko Risk Scanner:** Tap preset chips (`Cupsey (Risky)`, `Safe Demo`, `BONK`, `WIF`, `JUP`) or share any Solana CA from X, Telegram, or DexScreener via Android Share-Sheet. The scanner evaluates live CoinGecko metrics against your vault policy and supports 1-tap `Guarded swap · 1.00 USDC (chip co-sign)`.
4. **Activity and Biometric Rescue:** Tap *Safe token* for autonomous execution (with an Explorer link), then *Risky token* to trigger an on-chain firewall revert (`HardwareBiometricRequired`), WebSocket escalation to `CoSignModal`, and `AndroidKeyStore` `BiometricPrompt` (`secp256r1`) rescue.

---

## CoinGecko API Integration

AEGIS queries the **CoinGecko Onchain Analyst API** (`pro-api.coingecko.com`) exclusively from `aegis-proxy`. The API key never ships in the mobile APK or agent worker.

- **Live risk attestations (`aegis-proxy/src/riskEngine.ts`):** Combines `/onchain/simple/networks/solana/token_price/{addresses}`, `/onchain/networks/solana/tokens/{address}/info`, `/onchain/networks/solana/tokens/{address}/pools`, and `/onchain/networks/solana/tokens/{address}/top_holders?holders=10` to compute deepest pool liquidity, top-10 holder concentration (`top10Bps`), `gt_score`, and authority/honeypot flags (`mintable`, `freezable`, `honeypot`). These fields are packed into a 94-byte `Ed25519`-signed `RiskAttestation` with a 25-second expiry (enforced at `<= 30s` on-chain). Missing holder or price data fails closed (`503 COINGECKO_UNAVAILABLE` or `10_000 bps`).
- **OHLCV and market intelligence (`TokenIntelCard` + `OhlcvSparkline`):** `/onchain/networks/solana/pools/{pool}/ohlcv/minute` drives the area sparkline, 24h price change, and Pre-trade Firewall Decision banner.
- **Vault valuation, wallet PnL, and widget (`/api/vault-summary`):** Prices vault quote balances in USD, queries `/onchain/networks/solana/wallets/{address}/pnl` for owner wallet PnL, and updates the Android home-screen widget.
- **Pro WebSocket stream (`CoingeckoStream`):** Subscribes to `wss://stream.coingecko.com/v1` (`OnchainSimpleTokenPrice`) and forwards `PRICE_UPDATE` frames over `proxySocket` into the app's React Query caches.
- **Attribution:** Tappable `"Data powered by CoinGecko API"` attribution (`src/components/ui/attribution.tsx`) renders on Vault Home, Policy Scanner, Activity, `CoSignModal`, and the Android widget.

---

## Solana Mobile Integration

- **Native Android / Seeker client:** Bare React Native 0.88 and Expo (`xyz.aegis.firewall`) with custom Kotlin native modules (`modules/secp256r1`, `modules/widget-config`), compiled natively without WebViews.
- **Mobile Wallet Adapter (MWA):** `@wallet-ui/react-native-kit` handles wallet authorization, verified app identity (`/identity-icon.png`), and batched `signAndSendTransactionMessageWithSigners` calls (`deployAndFund`, `deposit_quote`, `withdraw_quote`, `set_policy`, and hardware-guarded swaps).
- **Seeker Genesis Token (SGT) verification:** `use-seeker-check.ts` checks Token-2022 SGT group membership (`GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te`) on mainnet via `@solana-mobile/skr-genesis-token`.
- **`AndroidKeyStore` `secp256r1` and `BiometricPrompt` (`Secp256r1Module.kt`):** Generates a hardware-backed P-256 keypair (using StrongBox when present), triggers biometric authentication, normalizes ECDSA signatures to low-S, and passes the 64-byte signature and 33-byte compressed pubkey to Solana's `Secp256r1SigVerify` precompile over the exact 128-byte canonical intent.
- **Android Share-Sheet CA scanner (`plugins/withShareSheet.js`):** Registers an `ACTION_SEND` (`text/plain`) intent filter on `MainActivity.kt` so sharing any Solana CA or URL from X, Telegram, or DexScreener deep-links into `aegis://policy?mint=<CA>`.
- **Home-screen widget (`AegisWidgetProvider.kt`):** Displays live CoinGecko USD balance, hourly cap meter, blocked attempt count, and a `↻ Refresh` action.

---

## System Architecture

AEGIS isolates custody, risk scoring, and execution across four boundaries so that compromising an off-chain service does not expose vault funds.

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

Every swap executes inside a single atomic Solana transaction containing four ordered instructions, whether authorized autonomously or rescued via hardware biometrics:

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

## On-Chain Security and Wire Contracts

### 1. Atomic Anti-Theft Introspection and Balance-Delta Invariant

In `begin_guarded_swap`, `aegis_vault` scans the `instructions` sysvar to confirm `finalize_guarded_swap` appears later in the same transaction, requires the executor's temporary quote escrow to start empty, and verifies either the oracle `Ed25519` attestation or the owner's `Secp256r1` signature. At settlement, `finalize_guarded_swap` checks that the vault's destination ATA gained at least `min_out` and that zero quote tokens remain in escrow:

```rust
assert_finalize_ix_present(
    &ctx.accounts.instructions_sysvar,
    ctx.program_id,
    &vault.key(),
)?;
require!(ctx.accounts.executor_quote_ata.amount == 0, AegisError::EscrowNotEmpty);
```

### 2. Fail-Closed CoinGecko Policy and Hard-Cap Enforcement

`MODE_AUTONOMOUS` enforces a 30-second attestation ceiling (`ATTESTATION_MAX_AGE_SECS = 30`), CoinGecko security flags (`honeypot`, `mintable`, `freezable`), minimum pool liquidity, maximum top-10 holder concentration, and the immutable rolling hourly hard cap (`HardwareBiometricRequired` when exceeded).

### 3. Canonical Cryptographic Wire Schemas

- **94-Byte `RiskAttestation` (`Ed25519` Oracle):** `vault_pubkey (32 B)` | `token_mint (32 B)` | `quote_price_usd_e6 (8 B LE)` | `pool_liquidity_usd_e6 (8 B LE)` | `top10_bps (2 B LE)` | `risk_flags (1 B)` | `expires_at_ts (8 B LE)` | `reserved (3 B)`
- **128-Byte Canonical Co-Sign Intent (`AndroidKeyStore` `Secp256r1`):** `vault (32 B)` | `target_mint (32 B)` | `quote_mint (32 B)` | `amount_in (8 B LE)` | `min_out (8 B LE)` | `nonce (8 B LE)` | `expires_at_ts (8 B LE)`

---

## Local Setup

### Prerequisites

- Node.js `>= 20.18` and `pnpm`
- JDK 17 and Android SDK (for building the Android APK)
- Rust, Anchor CLI, and Solana CLI (`>= Agave 4.4` for SBPF v3 devnet deploys)

### Local Workflow

```bash
# 1. Install dependencies, verify toolchain, generate oracle keypair, and copy .env templates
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

# 5. Boot proxy, agent, and adb reverse for Android emulator testing
make judge
pnpm android
```

> **Push delivery note:** `aegis-proxy` supports server-side FCM/Expo push dispatch via `POST /api/devices`; the Android client receives co-sign challenges over the auto-reconnecting WebSocket relay with 5-second durable SQLite polling.

---

## Live Deployment

| Component | Identifier / Endpoint |
|---|---|
| `aegis_vault` Program | `3SbwCGSpQCBDMMcDi7iQNb3ET3uh7eZhb4pv62w76X5t` |
| `aegis_devnet_amm` Program | `DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe` |
| Demo Vault PDA | `65Kv9PGDdd4yuNmUARVsUpaJq6qSY3q4pPLPixD7aZKG` |
| Safe Quote Mint (6 dec) | `AFXi5YNE4vcWrkpRJDbG5VbRVDMNwEsBg6WKZQmMQKZ5` |
| Risky Target Mint (9 dec) | `7BDxo5d2Lp8ydLKAq4vGod8ALoThtr3kBfU7sKjNvcdU` |
| Safe Target Mint (WIF proxy) | `7QL8z3Z1Snno4hMaKX9KqCdraDestvtk3dJik9PZdGXX` |
| Production Proxy Health | [aegis-proxy-production.up.railway.app/health](https://aegis-proxy-production.up.railway.app/health) |
| Android Release APK | [GitHub Releases v1.0.0](https://github.com/Kartikvyas1604/Aegis/releases/tag/v1.0.0) |
| Verified Autonomous Swap | [Solana Explorer (Devnet)](https://explorer.solana.com/tx/2PpVg8YKHcdgKw1GsSUMqVQ96wEvZ86aJrbC8wrK3ycUyepaXTAajyY9dn3drtjs6SX1BkBrN6sVn3NDzRSMJGq2?cluster=devnet) |
| Verified Hardware Rescue | [Solana Explorer (Devnet)](https://explorer.solana.com/tx/7kZz8daxrFtxmy4pG7krSEPBfEK8w3KjPvh9Sxo3drMmXGJ42dQBazDR1WCVxKXP7GzTNnPYy3xzo4vxLMctwCA?cluster=devnet) |

---

## Security Model

| Threat Vector | Mitigation |
|---|---|
| Malicious or compromised agent | The agent holds zero custody of vault ATAs. Every trade is constrained by `min_out` balance-delta checks and zero-remainder escrow assertions. |
| Compromised risk oracle | The oracle cannot alter policy thresholds or exceed the immutable hourly hard cap. Attestations expire after 30 seconds and bind exact vault and target mint keys. |
| Replay attacks | Each vault maintains a monotonic `nonce` checked in `begin_guarded_swap` and incremented in `finalize_guarded_swap`. Reused intents revert. |
| Signature laundering | Instruction introspection enforces `num_signatures == 1` and checks that signature, pubkey, and message offsets sit inside the precompile instruction (`u16::MAX` or self index). |
| API or data outages | Missing `COINGECKO_API_KEY`, upstream errors, or absent holder distributions fail closed (`503` or `10_000 bps`), blocking autonomous execution. |
| Administrative rug pull | No `admin_withdraw` or override instruction exists on-chain. Funds exit only to the verified MWA `owner` via `withdraw_quote`. |

---

## Contributing and License

See [CONTRIBUTING.md](CONTRIBUTING.md) for local verification requirements, commit conventions, and security reporting instructions.

AEGIS is licensed under the Apache License, Version 2.0. See [LICENSE.md](LICENSE.md) and [LICENSE](LICENSE) for full terms.

---

<p align="center">
  <sub>Market intelligence powered by the CoinGecko Analyst API. Built natively for Solana Mobile and Seeker.</sub>
</p>
