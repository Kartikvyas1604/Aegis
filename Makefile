# AEGIS — production DX (spec §5C: 3-command local boot)

.PHONY: setup test dev app proxy agent anchor-build anchor-deploy clean

setup:
	@echo "==> installing workspace dependencies"
	pnpm install
	pnpm --filter aegis-proxy --ignore-workspace install --ignore-workspace || (cd aegis-proxy && pnpm install --ignore-workspace)
	(cd aegis-agent && pnpm install --ignore-workspace)
	@echo "==> verifying toolchain"
	@node --version
	@pnpm --version
	@solana --version | head -1
	@anchor --version
	@echo "==> env templates (copy + fill; never commit real envs)"
	@test -f .env || cp .env.example .env
	@test -f aegis-proxy/.env || (cp aegis-proxy/.env.example aegis-proxy/.env && echo "  aegis-proxy/.env created — add COINGECKO_API_KEY")
	@test -f aegis-agent/.env || cp aegis-agent/.env.example aegis-agent/.env
	@test -f aegis-proxy/data/oracle-info.json || (node aegis-proxy/scripts/gen-oracle-key.mjs)
	@echo "✅ setup complete"

test: typecheck test-app anchor-test scan-secrets

typecheck:
	pnpm tsc --noEmit
	(cd aegis-proxy && pnpm exec tsc --noEmit)
	(cd aegis-agent && pnpm exec tsc --noEmit)

test-app:
	pnpm test

anchor-test:
	(cd anchor && NO_DNA=1 anchor test --skip-build)

scan-secrets:
	@echo "==> scanning tracked files for secrets"
	@! git grep -nE "CG-[A-Za-z0-9]{20,}|COINGECKO_API_KEY=CG|ORACLE_SECRET_KEY=[A-Za-z0-9+/]{20,}|AGENT_SECRET_KEY=[1-9A-HJ-NP-Za-km-z]{80,}" -- ':!*.md' ':!.env.example' ':!aegis-proxy/.env.example' ':!Makefile' 2>/dev/null || \
	(echo "❌ secret-like strings found in tracked files" && exit 1)
	@echo "✅ no secrets in tracked files"

dev: proxy agent

proxy:
	@echo "==> starting aegis-proxy on :8080"
	(cd aegis-proxy && pnpm start &)
	@sleep 4
	@curl -fsS localhost:8080/health >/dev/null && echo "✅ proxy healthy" || echo "❌ proxy unhealthy — check aegis-proxy/.env (COINGECKO_API_KEY, ORACLE_SECRET_KEY)"

agent:
	@echo "==> starting aegis-agent relay worker"
	(cd aegis-agent && pnpm bot &)
	@echo "✅ agent online (Ctrl+C to stop)"

app:
	pnpm android

anchor-build:
	(cd anchor && NO_DNA=1 anchor build)

anchor-deploy:
	@echo "==> NOTE: devnet requires SBPF v3 + an agave >= 4.4 CLI (see README)"
	(cd anchor && cargo-build-sbf --arch v3)
	solana program deploy --url devnet --program-id anchor/.keys/aegis_vault-keypair.json anchor/target/deploy/aegis_vault.so
	solana program deploy --url devnet --program-id anchor/.keys/aegis_devnet_amm-keypair.json anchor/target/deploy/aegis_devnet_amm.so

bootstrap-devnet:
	(cd aegis-agent && pnpm exec tsx scripts/setup-devnet.ts)

demo:
	(cd aegis-agent && pnpm exec tsx scripts/full-loop-demo.ts)

clean:
	rm -rf anchor/target aegis-proxy/data/aegis.sqlite* node_modules/.cache

.PHONY: judge

## Judge flow (emulator): proxy up + adb reverse + agent worker — everything a
## judge needs after installing the APK. Run on the host BEFORE opening the app.
judge:
	@echo "==> starting aegis-proxy (CoinGecko + relay)"
	@make proxy -s
	@echo "==> starting the agent relay worker"
	(cd aegis-agent && pnpm bot &)
	@echo "==> forwarding device localhost:8080 -> host:8080 (emulator)"
	@adb reverse tcp:8080 tcp:8080 || echo "  (adb not found — start the emulator first)"
	@echo "✅ judge flow ready — open AEGIS on the device/emulator"

.PHONY: tunnel

## Public HTTPS tunnel for aegis-proxy (Cloudflare quick tunnel — no account).
## The URL is printed; put it in .env as EXPO_PUBLIC_PROXY_URL and rebuild.
tunnel:
	@echo "==> starting a public Cloudflare tunnel to localhost:8080"
	@pkill -f "cloudflared tunnel" 2>/dev/null; sleep 1
	@cloudflared tunnel --url http://localhost:8080 2>&1 | while read line; do \
	  echo "$$line" | grep -oE "https://[a-z0-9-]+\.trycloudflare\.com" && break; \
	  echo "$$line" | grep -qE "Registered|connected" && echo "$$line" | head -1; \
	done
