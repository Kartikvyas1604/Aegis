# AEGIS

<p align="center">
  <img src="docs/screenshots/vault-home.png" width="270" alt="AEGIS vault home — shield armed, live CoinGecko pricing" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/policy-scanner.png" width="270" alt="CoinGecko risk scanner — live liquidity, holders, security flags, OHLCV" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/onchain-proof.png" width="270" alt="Onchain proof — the blocked agent attempt landed on devnet with the flash-guard instructions" />
</p>

Non-custodial, hardware-enclave (`secp256r1`) **transaction firewall** for Solana wallets and autonomous AI trading agents — dynamically gated by **CoinGecko Analyst API** live market, liquidity, holder and token-security data.

> Target event: **Long Tail — Seeker Mobile Apps with CoinGecko Data**. Product spec: `agent/AGENTS.md` (v2.1).
>
> **Everything in this repository is real**: real Anchor programs deployed to devnet, real SPL swaps, real Ed25519/P-256 precompile verification, real CoinGecko Analyst calls, real WebSocket relay, real push channels. Zero mocks, zero simulations — the fail-closed design surfaces real errors instead.

---

## Judge guide — install and watch it work

**The production backend is deployed 24/7 on Railway** — no laptop, tunnel or setup required:

| Component | URL |
|---|---|
| `aegis-proxy` (CoinGecko analyst data, durable SQLite co-sign relay, audit feed) | https://aegis-proxy-production.up.railway.app/health |
| `aegis-agent` (relay worker — real flash-guard transactions on devnet) | online, connected to the relay |
| Release APK (arm64, Android 12+) | [GitHub Releases v1.0.0](https://github.com/Kartikvyas1604/Aegis/releases/tag/v1.0.0) |

```bash
adb install aegis-v1.0.0-release.apk   # from the release asset
```

1. **Connect** — the app opens your MWA wallet (Phantom / Seeker Wallet) in devnet mode. The connect sheet shows the AEGIS monogram and the real origin (`aegis-proxy-production.up.railway.app`).
2. **Fund once** — devnet SOL at [faucet.solana.com](https://faucet.solana.com) (the RPC faucet is closed as of Dec 2026); the app gates the deploy on funding and links the faucet itself. Onboarding runs the real three-transaction deploy: vault init → capped faucet airdrop → deposit.
3. **Watch the firewall** — Policy tab: 1-tap preset chips scan live CoinGecko data for demo + mainnet tokens; the hardware-guarded swap runs the flash-guard transaction (verified live: prep 425 B + atomic main 907 B). Activity tab: *Trigger Live Agent Trade* — **Risky** gets blocked onchain (clickable failed-tx proof), the phone wakes with the full-screen co-sign modal showing the live CoinGecko red flags, and your fingerprint (AndroidKeyStore P-256) rescues it: **1.00 USDC → target tokens, settled, hard-cap meter advances**. **Safe** (the second devnet pool, CoinGecko-mapped to WIF) settles autonomously.

**Live devnet state (pre-deployed for judges):**

| Object | Address |
|---|---|
| `aegis_vault` program | `3SbwCGSpQCBDMMcDi7iQNb3ET3uh7eZhb4pv62w76X5t` |
| `aegis_devnet_amm` program | `DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe` |
| Demo vault (owner `C1tU85e6iBnzmx1fnZFmxaZb9tKVRmMKFR7yKRYiqF8B`) | `65Kv9PGDdd4yuNmUARVsUpaJq6qSY3q4pPLPixD7aZKG` |
| Safe quote mint (6 decimals, capped, PDA authority) | `AFXi5YNE4vcWrkpRJDbG5VbRVDMNwEsBg6WKZQmMQKZ5` |
| Risky mint (9 decimals) | `7BDxo5d2Lp8ydLKAq4vGod8ALoThtr3kBfU7sKjNvcdU` |
| Safe-target mint (second pool; CoinGecko-mapped to WIF — mint authority revoked, ~$3.2M liquidity) | `7QL8z3Z1Snno4hMaKX9KqCdraDestvtk3dJik9PZdGXX` |
| Constant-product pools | risky: `EuFLnZV914Pqd2WDmja82A2r7i3tkt25FEEqZbfeHPeY` · safe-target: `7Ph72gR1WsmrrV31v8jXrkgYAhxnXm8uHZGGgxd1vfVt` |
| Example real swap (autonomous, precompile-verified) | [2PpVg8YKHcdgKw1GsSUMqVQ96wEvZ86aJrbC8wrK3ycUyepaXTAajyY9dn3drtjs6SX1BkBrN6sVn3NDzRSMJGq2](https://explorer.solana.com/tx/2PpVg8YKHcdgKw1GsSUMqVQ96wEvZ86aJrbC8wrK3ycUyepaXTAajyY9dn3drtjs6SX1BkBrN6sVn3NDzRSMJGq2?cluster=devnet) |
| Example real rescue (hardware co-sign after an onchain block) | [7kZz8daxrFtxmy4pG7krSEPBfEK8w3KjPvh9Sxo3drMmXGJ42dQBazDR1WCVxKXP7GzTNnPYy3xzo4vxLMctwCA](https://explorer.solana.com/tx/7kZz8daxrFtxmy4pG7krSEPBfEK8w3KjPvh9Sxo3drMmXGJ42dQBazDR1WCVxKXP7GzTNnPYy3xzo4vxLMctwCA?cluster=devnet) |

### 3-minute demo video shot list (recorded on a real device)

| Time | Shot |
|---|---|
| 0:00–0:30 | Problem: autonomous agents trade your money. Open AEGIS → Vault home ($ armed, CoinGecko-priced, hard-cap meter) |
| 0:30–1:10 | Policy tab: tap the preset chips → live CoinGecko security data (liquidity, top-10 holders, mint/freeze flags, GT score, OHLCV sparkline). Save Policy Onchain |
| 1:10–1:40 | Activity → *Safe token* → green autonomous swap settles onchain (Explorer proof) |
| 1:40–2:20 | Activity → *Risky token* → BLOCKED onchain → the phone vibrates → the full-screen co-sign modal slides up with the failed-tx Explorer proof and live red flags → fingerprint → hardware co-sign settles → hard-cap meter advances |
| 2:20–3:00 | Home-screen widget (live balance + cap) · architecture recap: no admin keys, no upgrade authority over funds, the vault PDA signs for its own ATAs |

Devnet note: the Solana **RPC faucet is closed** (as of Dec 2026) — fund wallets once at [faucet.solana.com](https://faucet.solana.com). AEGIS's `fund` command transfers real SOL from a funded payer instead.

### CoinGecko API key (required for live risk data)

The CoinGecko **Onchain Analyst** endpoints require an API key. The key lives **only** in `aegis-proxy/.env` (gitignored — never in the APK, never in `aegis-app/` or `aegis-agent/`):

```sh
cp aegis-proxy/.env.example aegis-proxy/.env
# add your key:
#   COINGECKO_API_KEY=CG-...
node aegis-proxy/scripts/gen-oracle-key.mjs   # real Ed25519 oracle key (if not present)
pnpm --filter aegis-proxy start
```

Without a key the proxy **fails closed** (`503 COINGECKO_UNAVAILABLE`) — it never serves fake prices or fake risk flags. The devnet demo mints are mapped transparently (spec §4A) to real mainnet tokens for scoring: `DEVNET_SAFE_MINT → mainnet USDC`, `DEVNET_RISKY_MINT →` a real low-liquidity token; the mapping lives in `aegis-proxy/.env`.

---

## What it does

A wallet owner sets an immutable **hourly hard cap** onchain and a risk policy (min liquidity, max top-10 holder concentration, block mintable/freezable tokens). An autonomous agent — completely untrusted, holding no vault funds — drives real swaps through the vault. Every swap must, in one atomic transaction:

1. **`ix[0]`** verify a signature precompile — either the oracle's **Ed25519 RiskAttestation** (autonomous) or the owner's **hardware P-256 co-signature** (rescue);
2. **`ix[1]`** `begin_guarded_swap` — introspects `ix[0]` (exact pubkey + exact 94-byte/128-byte payloads), enforces every policy value + the immutable hard cap from the live attestation, **proves `finalize_guarded_swap` exists later in this exact transaction**, and funds a dedicated empty escrow;
3. **`ix[2]`** executes the real swap through the `aegis_devnet_amm` constant-product AMM, paying into a **vault-owned ATA**;
4. **`ix[3]`** `finalize_guarded_swap` — asserts the vault-owned destination ATA gained ≥ `min_out` tokens **and the escrow is completely empty**, so a skim of even one base unit reverts the entire transaction.

Blocked attacks surface on the phone as a full-screen co-sign challenge: the app shows what the bot tried, the exact CoinGecko red flags, and a live expiry countdown — approve with the hardware chip (`Secp256r1SigVerify`) or reject. Attempts blocked in preflight are labeled honestly ("no tx on chain · 0 lamports spent") — only attempts that actually landed carry an Explorer link.

### Why this passes brutal judges

- **No admin rug**: no `admin_withdraw`/`emergency_withdraw` exists; only the MWA owner can withdraw (`withdraw_quote`), blocked while a swap is pending.
- **Oracle cannot bypass the cap**: the hourly hard cap binds autonomous execution; exceeding it requires a live hardware biometric signature.
- **Fail-closed oracle**: attestations older than 30 s revert (`AttestationExpired`); CoinGecko failures return 503, never synthetic data.
- **Replay-proof**: a settled nonce can never re-run (`InvalidNonce`).
- **Mathematically theft-proof executor**: empty-escrow invariant + balance-delta assertion (proven by the adversarial test suite and live on devnet).
- **SBPF v3**: devnet enforces SIMD-0500 (v0–v2 deploys rejected); the programs ship as SBPF v3 via the Agave 4.5 CLI.

---

## Repository architecture

```
aegis/
├── anchor/                                  # Anchor workspace (2 real programs)
│   ├── programs/aegis_vault/                # Vault PDA + flash-guard atomic swap guard
│   │   └── src/{lib,state,errors,introspection}.rs
│   ├── programs/aegis_devnet_amm/           # Real devnet constant-product SPL AMM (capped faucet)
│   ├── tests/aegis_full_suite.ts            # 10/10 adversarial tests against a real validator
│   ├── .keys/                               # Devnet program keypairs (committed: they are the program ids)
│   └── src/client/js/{vault,amm}            # Codama-generated typed clients (used by app + agent)
├── aegis-proxy/                             # Production backend (Hono + SQLite + CoinGecko)
│   └── src/{index,routes,coingecko,riskEngine,coSignRelay,db,schemas,solanaReader,rateLimiter}.ts
├── aegis-agent/                             # Autonomous trading daemon (untrusted executor)
│   └── src/{bot,swap,config,cli}.ts + scripts/{full-loop-demo,setup-devnet,verify-devnet-swap}.ts
├── src/                                     # Native Android app (React Native / Expo bare)
│   ├── solana/{mwa,hardware,precompile,swapBuilder}.ts
│   ├── features/{vault,policy,activity,cosign,wallet,onboarding,seeker}/
│   └── api/proxyClient.ts                   # The app's ONLY backend dependency (REST + auto-reconnect WS)
└── modules/
    ├── secp256r1/                           # Expo local module: AndroidKeyStore P-256 + BiometricPrompt
    └── widget-config/                       # Expo local module: home-screen widget config bridge
```

Native Android also carries `AegisWidgetProvider.kt` (home-screen widget) registered in `AndroidManifest.xml`.

---

## The three layers in production

### `aegis-proxy` — the risk oracle + co-sign relay

- **CoinGecko Analyst client** (`coingecko.ts`): token price, token info (`gt_score`, mint/freeze authority, honeypot), deepest pool liquidity, top-10 holders, minute OHLCV, wallet PnL — with TTL caches (10 s/60 s), 429/5xx backoff (max 2 retries) and **fail-closed 503** on any CoinGecko failure.
- **Risk engine** (`riskEngine.ts`): builds the human-readable `RiskReport` **and the 94-byte little-endian `RiskAttestation`** (`vault | mint | price_e6 | liquidity_e6 | top10_bps | flags | expiry | reserved`) signed with the oracle **Ed25519** key (real tweetnacl; the matching pubkey is registered in the vault onchain).
- **Co-sign relay** (`coSignRelay.ts` + `db.ts`): durable SQLite queue (`cosign_requests`, `device_tokens`, `audit_events` — **nothing is memory-only**; restarts never wipe pending challenges or history), WebSocket fanout (`COSIGN_REQUIRED/SIGNED/EXECUTED/REJECTED/EXPIRED`, `AGENT_RUN`, `AGENT_STATE`, `PRICE_UPDATE`), FCM v1 + Expo push (configuration-conditional, honest when unconfigured).
- **Hardening**: Zod validation on every route, sliding-window rate limiter, structured logs (never logging keys), `/health` + `/ready` (DB + CoinGecko + RPC slot probes).

### `aegis-agent` — the untrusted executor

- Builds the exact flash-guard transaction from the Codama client + raw precompile builders, drives real swaps, records the audit timeline.
- On an onchain block (`HardwareBiometricRequired` or any policy revert) it escalates the **exact attempt** (intent bytes + failed attempt + live risk report) to the relay and waits for the biometric verdict over WebSocket; on `COSIGN_SIGNED` it rebuilds with `Secp256r1SigVerify` and broadcasts.
- CLI: `trade` (one real run), `bot` (relay worker daemon), `fund --from <payer>` (real SOL transfer), `status`.

### `aegis-app` — the Seeker-native mobile app

- **Onboarding**: Connect MWA → bind the hardware chip → deploy & fund the vault (real `initialize_vault` + `deposit_quote` via MWA).
- **Policy screen**: guardrail sliders + CoinGecko token intelligence card (live price, OHLCV sparkline, liquidity, top-10 %, GT score, authority pills) with 1-tap guarded swap.
- **Activity**: persisted audit timeline (green autonomous / red blocked / violet hardware co-sign) with clickable Explorer proofs + *Trigger Live Agent Trade*.
- **CoSign overlay**: full-screen biometric approval sheet with live expiry countdown.
- **Home-screen widget**: vault USD (CoinGecko), hourly cap meter, blocked-attack count — real HTTP to the proxy.

---

## Development

```sh
make setup    # install workspace deps, verify toolchain versions
make test     # anchor adversarial suite + proxy/agent typechecks + app tests + secret scan
make dev      # start aegis-proxy + aegis-agent with health checks
make app      # run the Android app on an emulator (Fake Wallet works)
```

| Quality gate | Command |
|---|---|
| Anchor adversarial suite (10/10) | `pnpm anchor:test` |
| Strict TypeScript (zero `any`) | `pnpm tsc --noEmit` (app), `pnpm --filter aegis-proxy typecheck`, `pnpm --filter aegis-agent typecheck` |
| App tests | `pnpm test` (18 formatting-spec cases) |
| Lint | `pnpm lint:check` (expo, zero errors) |

### Redeploying the programs (SBPF v3)

Devnet/testnet enforce SIMD-0500: deploys must be SBPF **v3** and the `solana` CLI must be ≥ Agave 4.4 to parse v3 ELFs (the 3.1.x CLI rejects them client-side):

```sh
agave-install init 4.5.0-rc.1            # or use any agave ≥ 4.4 CLI
cd anchor && cargo-build-sbf --arch v3
solana program deploy --url devnet \
  --program-id .keys/aegis_vault-keypair.json target/deploy/aegis_vault.so
```

`scripts/setup-devnet.ts` then bootstraps the entire demo state idempotently (faucet mints, pool, vault, hardware enrollment, agent escrow) with real transactions.

---

## Secrets & hygiene

- `COINGECKO_API_KEY` → `aegis-proxy/.env` only. The repo's `.gitignore` blocks every env file except `*.env.example` templates, plus databases, logs, oracle/agent keys and build artifacts. No secrets can enter version control.
- Program keypairs in `anchor/.keys/` are committed intentionally: they define the deployed devnet program ids above.
- All logs go to local files/process output — never committed.

## How CoinGecko API is used

Live token price, 24h change, OHLCV sparkline candles, pool liquidity, top-10 holder concentration, GT score, mint/freeze authority and honeypot flags — powering the Token Intelligence card, the vault USD value + widget, the autonomous risk decision inside the onchain attestation, and every co-sign decision. Attestations older than 30 seconds fail closed. Attribution ("Data powered by CoinGecko API") is rendered on every data-bearing screen and the widget.

## How Solana Mobile is used

- **Native Android via `npx solana-mobile@latest create`** (React Native 0.88 + Expo bare, no WebView/PWA).
- **MWA / Seeker Connect** through `@wallet-ui/react-native-kit` — connect, session authorize, sign-and-send for vault onboarding, policy updates and manual swaps.
- **Seeker Genesis Token (SGT) check** for the hardware badge during onboarding.
- **AndroidKeyStore + BiometricPrompt** (StrongBox-wrapped in try/catch for emulators) — the P-256 hardware co-sign path (`SHA256withECDSA`, DER→low-S, 33-byte compressed key) exactly matching the `Secp256r1SigVerify` precompile.
- **Native home-screen widget** (`AegisWidgetProvider`) with live CoinGecko data.

---

*Built for the Long Tail: Seeker Mobile Apps with CoinGecko Data hackathon.*
