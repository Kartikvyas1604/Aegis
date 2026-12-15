# Contributing to AEGIS

AEGIS is a non-custodial, hardware-enclave (`secp256r1`) transaction firewall for Solana wallets and autonomous trading agents. All contributions are held to a fail-closed, zero-simulation standard: no mock market data, no bypassed signature checks, and no relaxed TypeScript or on-chain invariants.

---

## Engineering Standards

1. **Non-custodial control:** Vault funds must remain strictly under owner PDA authority. Do not add administrative withdrawal paths, upgrade backdoors, or off-chain custody assumptions.
2. **Fail-closed behavior:** Missing CoinGecko data, expired attestations (`> 30s`), malformed precompile headers, or ambiguous hardware responses must revert or return explicit errors rather than synthetic defaults.
3. **Wire parity across runtimes:** Binary schemas (94-byte `RiskAttestation`, 128-byte `cosign_intent_bytes`, and Agave precompile headers) must remain byte-identical across Rust (`aegis_vault`), TypeScript (`aegis-proxy`, `aegis-agent`, mobile app), and Kotlin (`Secp256r1Module`).
4. **Strict TypeScript:** Zero `any` types across the mobile app, proxy, and agent packages (`tsc --noEmit`).

---

## Contribution Areas

- **On-chain programs (Rust / Anchor):** Extend `aegis_vault` guardrails, expand adversarial test coverage, or optimize compute-unit usage under SBPF v3.
- **Mobile and hardware enclave (React Native / Kotlin):** Improve `AndroidKeyStore` / StrongBox `secp256r1` UX, Seeker Genesis Token verification, MWA compatibility, or the Android home-screen widget.
- **Risk oracle and relay (`aegis-proxy`):** Improve CoinGecko Analyst resiliency, rate limiting, SQLite durability, or WebSocket/push delivery.
- **Autonomous executor (`aegis-agent`):** Improve swap execution, telemetry logging, and co-sign escalation handling.
- **Documentation:** Clarify protocol invariants, threat models, and local setup guides.

---

## Prerequisites

- Node.js (`>= 20.18`) and `pnpm` (`12.x`)
- Rust (`1.89.0+`) and Anchor CLI
- Agave / Solana CLI (`>= 4.4` required for SBPF v3 program builds and devnet deployments)
- JDK 17 and Android SDK (for native Android builds and Expo modules)
- CoinGecko Analyst API key (configured locally in `aegis-proxy/.env`; never commit real keys)

---

## Development Workflow

### 1. Fork and Branch

Create a focused branch from `main`:

```bash
git checkout -b feat/your-feature-name
```

### 2. Bootstrap Workspace

Install dependencies, check toolchain versions, copy `.env` templates, and generate a local Ed25519 oracle keypair:

```bash
make setup
```

Add `COINGECKO_API_KEY` to `aegis-proxy/.env` before starting `aegis-proxy` or `aegis-agent`.

### 3. Commit Conventions

Use scoped [Conventional Commits](https://www.conventionalcommits.org/) consistent with the repository history:

- `feat(vault): ...` for new on-chain instructions or guardrails
- `fix(app): ...` for mobile client fixes
- `security(proxy): ...` for hardening or validation fixes
- `test(anchor): ...` for adversarial or regression tests
- `docs(readme): ...` for documentation updates

### 4. Regenerate Clients After IDL Changes

If you modify instructions or account structs in the Anchor programs, rebuild and regenerate the Codama TypeScript clients so the mobile app and agent stay in sync:

```bash
pnpm anchor:setup
```

---

## Quality Gates

Pull requests must pass all checks below without skipped assertions or suppressed warnings:

| Check | Command | Purpose |
|---|---|---|
| Full suite | `make test` | Runs typechecks, app tests, Anchor adversarial tests, and secret scanning |
| TypeScript check | `pnpm tsc --noEmit` | Enforces strict typing across the mobile client (`make typecheck` covers proxy and agent) |
| App unit tests | `pnpm test` | Runs Vitest unit tests |
| Anchor adversarial suite | `pnpm anchor:test` | Verifies on-chain invariants against a local validator |
| Lint and format | `pnpm lint:check && pnpm format:check` | Enforces Expo ESLint and Prettier formatting |
| Secret scan | `make scan-secrets` | Blocks accidental commit of API keys or private keys |

---

## Pull Request Checklist

- [ ] Changes uphold all non-custodial and fail-closed guarantees.
- [ ] All quality gates (`make test`, `pnpm lint:check`, `pnpm format:check`) pass locally.
- [ ] No `.env` files, private keys, SQLite databases, or build outputs are staged.
- [ ] Any on-chain wire-format changes include matching updates and tests in both Rust and TypeScript.
- [ ] The PR description states what changed, why it is safe, and how it was verified.

---

## Security Disclosure

Do not open public GitHub issues for suspected vulnerabilities, including:

- Vault custody or escrow bypasses
- Precompile introspection or signature-laundering flaws
- Replay, nonce, or hard-cap bypasses
- Oracle key leakage or privilege escalation

Report vulnerabilities privately through GitHub Security Advisories (or email `vkartik013@gmail.com`) with reproduction steps, affected component, and potential impact.

---

## Code of Conduct

Keep discussions in issues, pull requests, and security reviews respectful, direct, and constructive.

---

## License

By submitting a contribution to AEGIS, you agree that your contribution is licensed under the Apache License, Version 2.0. See [LICENSE.md](LICENSE.md).
