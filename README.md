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

---

## Overview

Autonomous AI trading agents introduce a fundamental custody dilemma: granting an agent unrestricted wallet authority exposes all funds to prompt injection, hallucinated trades, rug pulls, and malicious token contracts, while requiring manual approval for every routine trade destroys autonomy.

**AEGIS** resolves this tension by placing an **unbypassable on-chain firewall** between the agent and your capital. Funds reside inside a non-custodial Solana vault Program Derived Address (PDA) governed by owner-defined risk rules and an **immutable hourly hard cap**. An autonomous agent holds zero custody of vault assets and can only execute swaps within a single atomic transaction validated by Solana native signature precompiles (`Ed25519SigVerify` and `Secp256r1SigVerify`).

When market conditions are clean and within policy bounds, the agent trades autonomously using short-lived cryptographic attestations backed by live CoinGecko Analyst data. The moment a trade violates any guardrail—insufficient pool liquidity, excessive top-10 holder concentration, active mint or freeze authority, honeypot flags, or hourly spend caps—the Solana runtime **reverts the transaction on-chain**. The blocked intent is immediately escalated to the owner's mobile device as a real-time biometric co-sign challenge backed by the device's hardware security chip (`AndroidKeyStore` / StrongBox `secp256r1`).

> **Zero-Simulation Design:** AEGIS operates with fail-closed semantics throughout the stack. Stale attestations expire after 30 seconds, missing CoinGecko market data returns `503` rather than synthetic defaults, and unauthorized executions are rejected deterministically by the on-chain program.

---

## Core Capabilities

- **Non-Custodial Vault Architecture:** Assets are held in vault-owned Associated Token Accounts (ATAs). No administrative override, backdoor, or emergency admin withdrawal instruction exists—only the Mobile Wallet Adapter (MWA) owner can withdraw funds via `withdraw_quote`.
- **Immutable Hourly Hard Cap:** Set once at vault initialization and enforced at the protocol layer. Neither the autonomous agent nor a compromised risk oracle can raise or bypass the rolling 3,600-second spend ceiling without a live hardware biometric signature.
- **Live CoinGecko Analyst Policy Gating:** Every autonomous swap requires a fresh 94-byte `Ed25519`-signed risk attestation derived from live CoinGecko token info, deepest pool liquidity, top-10 holder distribution, GT score, and security flags.
- **Hardware-Enclave Biometric Rescue (`secp256r1`):** Blocked or over-cap trades escalate in real time over the WebSocket relay (backed by 5-second durable SQLite challenge polling, with server-side FCM/Expo push dispatch endpoints ready at `POST /api/devices`) to the mobile companion app, where the user signs the exact 128-byte canonical trade intent using `AndroidKeyStore` (`SHA256withECDSA`, normalized low-S) verified natively by Solana's `Secp256r1SigVerify` precompile.
- **Mathematically Theft-Proof Execution:** Every swap runs inside a strict four-instruction atomic envelope (`flash-guard`) verified via Solana's `instructions` sysvar. If the executor skims even one base unit or fails to deliver the guaranteed minimum output to the vault's destination ATA, the entire transaction reverts.
- **Solana Seeker & Native Mobile Experience:** Built natively on React Native with Expo bare modules, integrating Mobile Wallet Adapter (MWA), Seeker Genesis Token (SGT) mainnet verification, biometric prompts, and an Android home-screen widget displaying live CoinGecko valuation and hourly cap telemetry.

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

### Architectural Layers

1. **On-Chain Programs (`aegis_vault` & `aegis_devnet_amm`):**
   Written in Rust with Anchor and compiled to **SBPF v3** (SIMD-0500 compatible), `aegis_vault` acts as the immutable policy enforcer and escrow verifier. It inspects preceding and subsequent instructions in the same transaction via the `instructions` sysvar, ensuring precompile signature verification runs before `begin_guarded_swap` and `finalize_guarded_swap` settles cleanly at the end.
2. **Risk Oracle & Co-Sign Relay (`aegis-proxy`):**
   A hardened Hono server backed by durable SQLite persistence (`cosign_requests`, `device_tokens`, `audit_events`) and an auto-reconnecting WebSocket relay. It queries the CoinGecko Analyst API, caches telemetry briefly with strict TTLs, computes risk reports, signs 94-byte `RiskAttestation` payloads with its `Ed25519` oracle key, and delivers blocked intents to the owner's device via WebSocket (with server-side FCM/Expo push dispatch ready via `POST /api/devices`). It holds **no signing authority over vault funds**.
3. **Autonomous Trading Daemon (`aegis-agent`):**
   An untrusted worker process that constructs flash-guard transactions using Codama-generated `@solana/kit` clients. When an autonomous swap violates on-chain guardrails and reverts, the agent captures the exact failed transaction proof and 128-byte canonical intent, escalates it to the relay, and awaits a hardware `secp256r1` signature before rebuilding and broadcasting the rescue transaction.
4. **Native Android Mobile Client (`AEGIS`):**
   A bare React Native application implementing the **Titanium Cobalt** design system. It manages MWA wallet sessions, verifies Seeker Genesis Token ownership on mainnet, exposes native `Secp256r1` hardware signing and `WidgetConfig` bridges to Kotlin/AndroidKeyStore, and renders real-time CoinGecko intelligence alongside an auditable activity timeline.

---

## Atomic Flash-Guard Execution Flow

Every swap—whether autonomous or hardware-rescued—must execute inside a single atomic Solana transaction containing four ordered steps:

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
        Proxy->>Phone: Push / WebSocket COSIGN_REQUIRED challenge
        Phone->>Phone: User reviews risk flags & approves via BiometricPrompt (P-256)
        Phone->>Proxy: Submit 64-byte low-S Secp256r1 signature + 33-byte pubkey
        Proxy-->>Agent: Broadcast COSIGN_SIGNED
        Agent->>Chain: Rebuild Tx [Secp256r1Verify -> begin_guarded_swap -> AMM swap -> finalize_guarded_swap]
        Chain-->>Phone: Rescue swap settles & hard-cap meter updates
    end
```

---

## Critical On-Chain Security & Wire Contracts

The security of AEGIS rests on deterministic on-chain verification rather than off-chain trust. Below are the core protocol primitives enforced inside `aegis_vault`.

### 1. Atomic Anti-Theft Introspection & Balance-Delta Invariant

In `begin_guarded_swap`, the vault program inspects the transaction's instruction sysvar to prove `finalize_guarded_swap` is scheduled later in the exact same transaction, requires the executor's temporary quote escrow to start completely empty, and validates either the oracle's `Ed25519` attestation or the owner's `Secp256r1` hardware signature. At settlement, `finalize_guarded_swap` verifies the destination ATA delta and enforces a zero-remainder escrow invariant—reverting the entire transaction if a single base unit is skimmed:

```rust
// Anti-theft: finalize_guarded_swap (exact discriminator + vault key)
// must already be scheduled later in this exact transaction.
assert_finalize_ix_present(
    &ctx.accounts.instructions_sysvar,
    ctx.program_id,
    &vault.key(),
)?;

// Executor escrow must start EMPTY so pre-existing balances cannot mask a skim.
require!(ctx.accounts.executor_quote_ata.amount == 0, AegisError::EscrowNotEmpty);
```

```rust
pub fn finalize_guarded_swap(ctx: Context<FinalizeGuardedSwap>) -> Result<()> {
    let vault = &mut ctx.accounts.vault;
    require!(vault.pending_swap_active, AegisError::NoPendingSwap);

    // Proves the vault-owned destination ATA received at least min_out tokens.
    let delta = ctx
        .accounts
        .vault_dest_ata
        .amount
        .saturating_sub(vault.pending_dest_pre_balance);
    require!(delta >= vault.pending_min_out, AegisError::UnderMinimumOut);

    // Not one base unit may remain in the executor escrow.
    require!(
        ctx.accounts.executor_quote_ata.amount == 0,
        AegisError::ExecutorQuoteRemainder
    );

    vault.pending_swap_active = false;
    vault.nonce = vault.nonce.checked_add(1).ok_or(AegisError::InvalidNonce)?;
    Ok(())
}
```

### 2. Fail-Closed CoinGecko Policy & Hard-Cap Enforcement

When executing in `MODE_AUTONOMOUS`, `begin_guarded_swap` enforces a strict 30-second attestation ceiling (`ATTESTATION_MAX_AGE_SECS = 30`), checks live CoinGecko security flags (`honeypot`, `mintable`, `freezable`), liquidity depth, holder concentration, and the immutable rolling hourly cap:

```rust
require!(
    att.expires_at_ts > now
        && att.expires_at_ts.saturating_sub(now) <= ATTESTATION_MAX_AGE_SECS,
    AegisError::AttestationExpired
);

let honeypot = att.risk_flags & FLAG_HONEYPOT != 0;
require!(!honeypot, AegisError::HoneypotBlocked);
if vault.block_mintable {
    require!(att.risk_flags & FLAG_MINTABLE == 0, AegisError::MintableTokenBlocked);
}
if vault.block_freezable {
    require!(att.risk_flags & FLAG_FREEZABLE == 0, AegisError::FreezableTokenBlocked);
}
require!(
    att.pool_liquidity_usd_e6 >= vault.min_pool_liquidity_usd_e6,
    AegisError::InsufficientPoolLiquidity
);
require!(
    att.top10_bps <= vault.max_top10_holder_bps,
    AegisError::HolderConcentrationTooHigh
);

// Immutable rolling hourly hard cap — exceeding it escalates to hardware biometric rescue.
let new_spent = vault
    .spent_in_window_quote
    .checked_add(amount_in)
    .ok_or(AegisError::OverHardCap)?;
require!(
    new_spent <= vault.hard_cap_quote_per_hour,
    AegisError::HardwareBiometricRequired
);
```

### 3. Canonical Cryptographic Wire Schemas

Both signature precompile verifiers parse the 16-byte Agave precompile header and enforce that the public key, signature, and message bytes all reside within the precompile instruction itself—preventing signature laundering across instructions:

- **94-Byte `RiskAttestation` (Signed by `Ed25519` Oracle):**
  `vault_pubkey (32 B)` | `token_mint (32 B)` | `quote_price_usd_e6 (8 B LE)` | `pool_liquidity_usd_e6 (8 B LE)` | `top10_bps (2 B LE)` | `risk_flags (1 B)` | `expires_at_ts (8 B LE)` | `reserved (3 B)`
- **128-Byte Canonical Co-Sign Intent (Signed by `AndroidKeyStore` `Secp256r1` Enclave):**

```rust
pub fn cosign_intent_bytes(
    vault: &Pubkey,
    target_mint: &Pubkey,
    quote_mint: &Pubkey,
    amount_in: u64,
    min_out: u64,
    nonce: u64,
    expires_at_ts: i64,
) -> [u8; COSIGN_INTENT_LEN] {
    let mut out = [0u8; COSIGN_INTENT_LEN];
    out[0..32].copy_from_slice(vault.as_ref());
    out[32..64].copy_from_slice(target_mint.as_ref());
    out[64..96].copy_from_slice(quote_mint.as_ref());
    out[96..104].copy_from_slice(&amount_in.to_le_bytes());
    out[104..112].copy_from_slice(&min_out.to_le_bytes());
    out[112..120].copy_from_slice(&nonce.to_le_bytes());
    out[120..128].copy_from_slice(&expires_at_ts.to_le_bytes());
    out
}
```

---

## Live Deployment & Verification (Solana Devnet)

AEGIS is deployed end-to-end with live Solana devnet programs, a 24/7 production proxy relay, an active autonomous worker, and a signed Android release build.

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
