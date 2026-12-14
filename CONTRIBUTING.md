# Contributing to AEGIS

Thank you for your interest in contributing to **AEGIS** — a non-custodial, hardware-enclave (`secp256r1`) transaction firewall for Solana wallets and autonomous AI trading agents.

AEGIS is security-critical financial software. Every contribution is held to a **fail-closed, zero-simulation** standard: no mock market data, no bypassed signature checks, and no relaxed TypeScript or on-chain invariants.

---

## Core Engineering Principles

1. **Non-Custodial First:** Vault funds must remain strictly under owner PDA control. Never introduce administrative withdrawal paths, upgrade backdoors, or off-chain custody assumptions.
2. **Fail-Closed Semantics:** Missing CoinGecko telemetry, expired attestations (`> 30s`), malformed precompile headers, or ambiguous hardware responses must always revert or return explicit errors—never fall back to synthetic defaults.
3. **Byte-Exact Wire Parity:** Cryptographic schemas (the 94-byte `RiskAttestation`, the 128-byte `cosign_intent_bytes`, and Agave precompile headers) must remain bit-for-bit aligned across Rust (`aegis_vault`), TypeScript (`aegis-proxy`, `aegis-agent`, mobile client), and Kotlin (`Secp256r1Module`).
4. **Zero-Any Type Safety:** Strict TypeScript (`tsc --noEmit`) with zero `any` types across the mobile app, proxy, and agent packages.

---

## Ways to Contribute

- **On-Chain Programs (Rust / Anchor):** Improve `aegis_vault` guardrails, expand adversarial test coverage, or optimize compute-unit efficiency under SBPF v3.
- **Mobile & Hardware Enclave (React Native / Kotlin):** Enhance AndroidKeyStore / StrongBox `secp256r1` UX, Seeker Genesis Token flows, MWA compatibility, or native home-screen widget telemetry.
- **Risk Oracle & Relay (`aegis-proxy`):** Improve CoinGecko Analyst resiliency, rate limiting, SQLite durability, or WebSocket/push delivery reliability.
- **Autonomous Executor (`aegis-agent`):** Expand swap routing verification, telemetry logging, and escalation handling.
- **Documentation & Design:** Clarify protocol invariants, threat models, and developer onboarding guides.

---

## Prerequisites

Before setting up a local development environment, ensure the following tools are installed:

- **Node.js** (LTS) and **pnpm** (`12.x` workspace manager)
- **Rust** (`1.89.0+`) and **Anchor CLI**
- **Agave / Solana CLI** (`>= 4.4` required for SBPF v3 program builds and devnet deployments)
- **Android SDK & JDK** (for building the native Android app and custom Expo modules)
- **CoinGecko Analyst API Key** (required in local `aegis-proxy/.env`; never commit real keys)

---

## Development Workflow

### 1. Fork & Branch

Fork the repository, clone your fork, and create a focused branch from `main`:

```bash
git checkout -b feat/your-feature-name
```

### 2. Bootstrap Workspace

Initialize workspace dependencies, environment templates, and the local Ed25519 oracle keypair via the repository Makefile:

```bash
make setup
```

Add your `COINGECKO_API_KEY` to `aegis-proxy/.env` before starting the proxy or agent services.

### 3. Follow Commit Conventions

Use clear, scoped [Conventional Commits](https://www.conventionalcommits.org/) matching the repository history:

- `feat(vault): ...` — new on-chain instruction or guardrail
- `fix(app): ...` — bug fix in the mobile client
- `security(proxy): ...` — hardening or validation fix
- `test(anchor): ...` — adversarial or regression tests
- `docs(readme): ...` — documentation updates

### 4. Regenerate Clients When Changing Program IDLs

If you modify instructions or account structs in the Anchor programs, rebuild the programs and regenerate the Codama TypeScript clients so the mobile app and agent stay synchronized:

```bash
pnpm anchor:setup
```

---

## Quality Gates & Testing

All pull requests must pass the full verification suite without skipped assertions or suppressed warnings:

| Check | Command | Purpose |
|---|---|---|
| **Full Suite** | `make test` | Runs typechecks, app tests, Anchor adversarial tests, and secret scanning |
| **TypeScript Check** | `pnpm tsc --noEmit` | Enforces strict typing across the mobile client (and `make typecheck` for proxy/agent) |
| **App Unit Tests** | `pnpm test` | Runs Vitest unit tests |
| **Anchor Adversarial Suite** | `pnpm anchor:test` | Verifies on-chain invariants against a local validator |
| **Lint & Format** | `pnpm lint:check && pnpm format:check` | Enforces Expo ESLint and Prettier rules |
| **Secret Scan** | `make scan-secrets` | Blocks accidental commit of API keys or private keys |

---

## Pull Request Checklist

Before submitting a pull request, confirm that:

- [ ] Your changes uphold all non-custodial and fail-closed guarantees.
- [ ] All quality gates (`make test`, `pnpm lint:check`, `pnpm format:check`) pass locally.
- [ ] No `.env` files, private keys, SQLite databases, or build artifacts are staged.
- [ ] Any changes to on-chain wire formats include matching updates and tests in both Rust and TypeScript.
- [ ] The PR description clearly explains **what** changed, **why** it is safe, and **how** it was tested.

---

## Security & Vulnerability Disclosure

**Do not open public GitHub issues for suspected security vulnerabilities**, including:

- Vault custody or escrow bypasses
- Precompile introspection or signature-laundering flaws
- Replay, nonce, or cap-bypass bugs
- Oracle key leakage or privilege escalation

Instead, report vulnerabilities privately to the repository maintainer via GitHub Security Advisories (or email `vkartik013@gmail.com`) with reproduction details, affected component, and potential impact. We will acknowledge reports promptly and coordinate a fix before public disclosure.

---

## Code of Conduct

All contributors are expected to communicate respectfully, constructively, and professionally in issues, pull requests, and security discussions. Harassment, bad-faith behavior, or intentional sabotage is not tolerated.

---

## License

By submitting a contribution to AEGIS, you agree that your contribution will be licensed under the **Apache License, Version 2.0**, as detailed in [LICENSE.md](LICENSE.md).
