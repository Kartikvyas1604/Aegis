import { z } from 'zod'
import type { Hono } from 'hono'
import type { CoingeckoClient, PoolEntry } from './coingecko'
import type { RiskEngine } from './riskEngine'
import type { CoSignRelay } from './coSignRelay'
import type { SolanaReader } from './solanaReader'
import type { CosignChallengePayload } from './coSignRelay'
import type { RateLimiter } from './rateLimiter'
import {
  countBlockedEvents,
  expireStaleCoSigns,
  getCoSignRequest,
  getDatabase,
  getDeviceToken,
  insertAuditEvent,
  insertCoSignRequest,
  listAuditEvents,
  listPendingCoSigns,
  updateCoSignStatus,
  upsertDeviceToken,
  getDeviceToken as readDeviceToken,
  type CoSignRequestRow,
} from './db'
import {
  activityQuery,
  agentRecordBody,
  agentRunBody,
  attestBody,
  cosignRejectBody,
  cosignRequestBody,
  cosignSubmitBody,
  deviceRegisterBody,
  mintQuery,
  ohlcvQuery,
  vaultSummaryQuery,
} from './schemas'
import { CoingeckoUnavailableError } from './coingecko'
import { CoingeckoDataError } from './riskEngine'
import * as bs58 from './base58'

/**
 * Typed route surface (spec §4C) — the exact API the app's proxyClient
 * consumes, plus the agent-facing co-sign plumbing. Every route validates
 * with Zod, fails closed on data errors, and persists state in SQLite.
 */

interface RouteDeps {
  cg: CoingeckoClient
  riskEngine: RiskEngine
  relay: CoSignRelay
  solana: SolanaReader
  rateLimiter: RateLimiter
}

export function createRoutes(app: Hono, deps: RouteDeps): void {
  const { cg, riskEngine, relay, solana, rateLimiter } = deps

  // -- health & readiness -------------------------------------------------

  app.get('/health', (c) => c.json({ ok: true, agentOnline: relay.agentOnline }))

  app.get('/ready', async (c) => {
    const checks: Record<string, 'ok' | 'error'> = {}
    // DB check.
    try {
      getDatabase().prepare('SELECT 1').get()
      checks.database = 'ok'
    } catch {
      checks.database = 'error'
    }
    // CoinGecko connectivity (a real cheap call — prices of the quote mint).
    try {
      await cg.tokenPrices([riskEngine.resolveRiskMint('So11111111111111111111111111111111111111112')])
      checks.coingecko = 'ok'
    } catch {
      checks.coingecko = 'error'
    }
    // Solana RPC slot.
    try {
      const slot = await solana.getSlot()
      checks.solana_rpc = slot > 0 ? 'ok' : 'error'
    } catch {
      checks.solana_rpc = 'error'
    }
    const ok = Object.values(checks).every((v) => v === 'ok')
    return c.json({ ok, checks }, ok ? 200 : 503)
  })

  // -- rate limiting middleware -------------------------------------------

  app.use('/api/*', async (c, next) => {
    const ip = c.req.header('x-forwarded-for') ?? 'local'
    if (!rateLimiter.take(ip)) {
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests — slow down.' } }, 429)
    }
    await next()
  })

  // -- CoinGecko risk surface ---------------------------------------------

  app.get('/api/token-risk', async (c) => {
    const query = mintQuery.safeParse(c.req.query())
    if (!query.success) return badRequest(c, query.error)
    try {
      const report = await riskEngine.analyze(query.data.mint)
      // The raw attestation bytes travel only through /api/attest.
      const { attestation: _attestation, ...publicReport } = report as unknown as Record<string, unknown>
      void _attestation
      return c.json(publicReport)
    } catch (error) {
      return coingeckoError(c, error)
    }
  })

  app.post('/api/attest', async (c) => {
    const body = attestBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return badRequest(c, body.error)
    try {
      const report = await riskEngine.analyze(body.data.mint)
      const raw = (report as unknown as { attestation: Uint8Array }).attestation
      // Re-bind the attestation to the requesting vault.
      const bound = bindVaultToAttestation(raw, body.data.vault)
      const signature = riskEngine.signAttestation(bound)
      return c.json({
        attestationHex: Buffer.from(bound).toString('hex'),
        attestationSignature: bs58.encode(signature),
        oracle: riskEngine.oraclePublicKeyBase58,
        expiresAtTs: report.expiresAtTs,
        riskReport: report,
      })
    } catch (error) {
      return coingeckoError(c, error)
    }
  })

  app.get('/api/ohlcv', async (c) => {
    const query = ohlcvQuery.safeParse(c.req.query())
    if (!query.success) return badRequest(c, query.error)
    try {
      const riskMint = riskEngine.resolveRiskMint(query.data.mint)
      const pools = await cg.tokenPools(riskMint)
      const deepest = deepestPoolFor(pools)
      if (!deepest?.address) {
        return c.json({ error: { code: 'COINGECKO_DATA_MISSING', message: `No live pool found for ${riskMint}` } }, 503)
      }
      const candles = await cg.poolOhlcvMinute(deepest.address, query.data.limit)
      return c.json(
        candles.map((candle) => ({
          timestamp: candle.timestamp,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
        })),
      )
    } catch (error) {
      return coingeckoError(c, error)
    }
  })

  // -- audit timeline ------------------------------------------------------

  app.get('/api/activity', async (c) => {
    const query = activityQuery.safeParse(c.req.query())
    if (!query.success) return badRequest(c, query.error)
    expireStaleCoSigns()
    const events = listAuditEvents(query.data.vault, query.data.limit)
    return c.json(
      events.map((row) => ({
        id: String(row.id),
        mode: row.mode,
        status: row.status,
        txSig: row.tx_sig ?? '',
        vaultPubkey: row.vault_pubkey,
        balanceDelta: row.balance_delta ?? '',
        reason: row.reason ?? undefined,
        createdAt: row.created_at,
      })),
    )
  })

  app.post('/api/agent/record', async (c) => {
    const body = agentRecordBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return badRequest(c, body.error)
    const row = insertAuditEvent({
      vault_pubkey: body.data.vaultPubkey,
      mode: body.data.mode,
      tx_sig: body.data.txSig ?? null,
      status: body.data.status,
      reason: body.data.reason ?? null,
      balance_delta: body.data.balanceDelta ?? null,
    })
    if (body.data.challengeId && body.data.status === 'confirmed') {
      const updated = updateCoSignStatus(body.data.challengeId, 'EXECUTED', {
        final_tx_sig: body.data.txSig ?? null,
      })
      if (updated) relay.executed(updated.id, updated.final_tx_sig ?? body.data.txSig ?? '')
    }
    return c.json({ id: String(row.id) })
  })

  // -- vault summary (home-screen widget + vault home) ----------------------

  app.get('/api/vault-summary', async (c) => {
    const query = vaultSummaryQuery.safeParse(c.req.query())
    if (!query.success) return badRequest(c, query.error)
    try {
      const summary = await solana.readVaultSummary(query.data.vault, cg, riskEngine)
      summary.blockedCount = countBlockedEvents(query.data.vault)
      return c.json(summary)
    } catch (error) {
      return coingeckoError(c, error)
    }
  })

  // -- co-sign relay (spec 4C5) --------------------------------------------

  app.post('/api/cosign/request', async (c) => {
    const body = cosignRequestBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return badRequest(c, body.error)
    const id = crypto.randomUUID()
    const row = insertCoSignRequest({
      id,
      vault_pubkey: body.data.vaultPubkey,
      target_mint: body.data.targetMint,
      quote_mint: body.data.quoteMint,
      amount_in: body.data.amountInRaw,
      min_out: body.data.minOutRaw,
      nonce: body.data.nonce,
      expires_at: body.data.expiresAtTs,
      raw_128_hex: body.data.raw128BytesHex.toLowerCase(),
      failed_tx_sig: body.data.failedTxSig,
      risk_json: body.data.riskReport ? JSON.stringify(body.data.riskReport) : '{}',
    })
    const challenge = rowToChallenge(row)
    await relay.escalate(challenge)
    return c.json({ id, status: row.status }, 201)
  })

  app.post('/api/cosign/submit', async (c) => {
    const body = cosignSubmitBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return badRequest(c, body.error)
    const row = getCoSignRequest(body.data.id)
    if (!row) return notFound(c, 'COSIGN_NOT_FOUND', 'No such co-sign challenge.')
    if (row.status !== 'PENDING') return conflict(c, 'COSIGN_NOT_PENDING', `Challenge is ${row.status}.`)
    if (row.expires_at <= Math.floor(Date.now() / 1000)) {
      updateCoSignStatus(row.id, 'EXPIRED')
      return conflict(c, 'COSIGN_EXPIRED', 'The challenge window expired — the agent stopped retrying.')
    }
    const updated = updateCoSignStatus(row.id, 'SIGNED', {
      secp256r1_sig_hex: body.data.secp256r1SigHex.toLowerCase(),
      hardware_pubkey_hex: body.data.hardwarePubkeyHex.toLowerCase(),
    })
    relay.signed(row.id, body.data.secp256r1SigHex, body.data.hardwarePubkeyHex)
    return c.json({ status: updated?.status ?? 'SIGNED' })
  })

  app.post('/api/cosign/reject', async (c) => {
    const body = cosignRejectBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return badRequest(c, body.error)
    const row = getCoSignRequest(body.data.id)
    if (!row) return notFound(c, 'COSIGN_NOT_FOUND', 'No such co-sign challenge.')
    if (row.status !== 'PENDING' && row.status !== 'SIGNED') {
      return conflict(c, 'COSIGN_NOT_PENDING', `Challenge is ${row.status}.`)
    }
    const updated = updateCoSignStatus(row.id, 'REJECTED')
    relay.rejected(row.id)
    return c.json({ status: updated?.status ?? 'REJECTED' })
  })

  // NOTE: `pending` MUST be registered before the `:id` route — otherwise
  // Hono matches "pending" as an id and returns COSIGN_NOT_FOUND forever.
  app.get('/api/cosign/pending', async (c) => {
    const vault = c.req.query('vault')
    const parsed = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).safeParse(vault)
    if (!parsed.success) return badRequest(c, parsed.error)
    expireStaleCoSigns()
    return c.json(listPendingCoSigns(parsed.data).map(rowToChallenge))
  })

  app.get('/api/cosign/:id', async (c) => {
    const id = c.req.param('id')
    if (!/^[0-9a-fA-F-]{36}$/.test(id)) return notFound(c, 'COSIGN_NOT_FOUND', 'No such co-sign challenge.')
    const row = getCoSignRequest(id)
    if (!row) return notFound(c, 'COSIGN_NOT_FOUND', 'No such co-sign challenge.')
    return c.json(rowToChallenge(row))
  })

  // -- agent worker registry ------------------------------------------------

  app.get('/api/agent/status', (c) => c.json({ online: relay.agentOnline }))

  app.post('/api/agent/run', async (c) => {
    const body = agentRunBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return badRequest(c, body.error)
    if (!relay.agentOnline) {
      return c.json({ accepted: false, reason: 'AGENT_OFFLINE' }, 200)
    }
    const runId = crypto.randomUUID()
    relay.broadcastAgents({ type: 'AGENT_RUN', vault: body.data.vaultPubkey, tokenKind: body.data.tokenKind, runId })
    return c.json({ accepted: true, runId }, 202)
  })

  // -- device push registration --------------------------------------------

  app.post('/api/devices', async (c) => {
    const body = deviceRegisterBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return badRequest(c, body.error)
    upsertDeviceToken({
      vault_pubkey: body.data.vaultPubkey,
      push_token: body.data.pushToken,
      push_kind: body.data.pushKind,
    })
    // Keep a process-level lookup for the push sender (cheap, honest: DB is
    // still the source of truth and is re-read on boot).
    const tokens = (globalThis as { __aegisExpoTokens?: Map<string, string>; __aegisFcmTokens?: Map<string, string> })
    tokens.__aegisExpoTokens ??= new Map()
    tokens.__aegisFcmTokens ??= new Map()
    if (body.data.pushKind === 'expo') tokens.__aegisExpoTokens.set(body.data.vaultPubkey, body.data.pushToken)
    else tokens.__aegisFcmTokens.set(body.data.vaultPubkey, body.data.pushToken)
    const stored = readDeviceToken(body.data.vaultPubkey)
    return c.json({ ok: true, updatedAt: stored?.updated_at })
  })

  app.get('/api/devices', async (c) => {
    const vault = c.req.query('vault')
    const parsed = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).safeParse(vault)
    if (!parsed.success) return badRequest(c, parsed.error)
    const row = getDeviceToken(parsed.data)
    return c.json(row ? { pushKind: row.push_kind, updatedAt: row.updated_at } : null)
  })
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function deepestPoolFor(pools: PoolEntry[]): PoolEntry | null {
  return pools.reduce<PoolEntry | null>((best, pool) => {
    const liquidity = Number(pool.reserve_in_usd ?? 0)
    if (!Number.isFinite(liquidity) || liquidity <= 0) return best
    if (!best || Number(best.reserve_in_usd ?? 0) < liquidity) return pool
    return best
  }, null)
}

function rowToChallenge(row: CoSignRequestRow): CosignChallengePayload {
  const risk = safeParseRisk(row.risk_json)
  return {
    id: row.id,
    vaultPubkey: row.vault_pubkey,
    targetMint: row.target_mint,
    quoteMint: row.quote_mint,
    amountInRaw: row.amount_in,
    minOutRaw: row.min_out,
    estimatedUsd: risk.priceUsd != null ? risk.priceUsd * (Number(row.amount_in) / 1_000_000) : 0,
    nonce: row.nonce,
    expiresAtTs: row.expires_at,
    raw128BytesHex: row.raw_128_hex,
    failedTxSig: row.failed_tx_sig,
    riskReport: risk,
    status: row.status,
    createdAt: row.created_at,
  }
}

function safeParseRisk(json: string): { priceUsd?: number; symbol?: string; [key: string]: unknown } {
  try {
    return JSON.parse(json) as { priceUsd?: number; symbol?: string }
  } catch {
    return {}
  }
}

/** Rewrites the 32-byte vault field of a 94-byte attestation to the caller's vault. */
function bindVaultToAttestation(attestation: Uint8Array, vault: string): Uint8Array {
  const bytes = Uint8Array.from(attestation)
  bytes.set(bs58.decode(vault), 0)
  return bytes
}

function badRequest(c: unknown, error: z.ZodError): Response {
  const first = error.issues[0]
  return (c as { json: (b: unknown, s?: number) => Response }).json(
    {
      error: {
        code: 'VALIDATION_ERROR',
        message: `${first?.path.join('.') ?? 'input'}: ${first?.message ?? 'invalid'}`,
      },
    },
    400,
  )
}

function notFound(c: { json: (b: unknown, s?: number) => Response }, code: string, message: string): Response {
  return c.json({ error: { code, message } }, 404)
}

function conflict(c: { json: (b: unknown, s?: number) => Response }, code: string, message: string): Response {
  return c.json({ error: { code, message } }, 409)
}

function coingeckoError(c: { json: (b: unknown, s?: number) => Response }, error: unknown): Response {
  if (error instanceof CoingeckoUnavailableError) {
    return c.json({ error: { code: error.code, message: error.message } }, 503)
  }
  if (error instanceof CoingeckoDataError) {
    return c.json({ error: { code: error.code, message: error.message } }, 503)
  }
  return c.json(
    { error: { code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : 'Unknown error' } },
    500,
  )
}
