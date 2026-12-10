import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { WebSocketServer } from 'ws'
import 'dotenv/config'
import { createServer } from 'node:http'

/**
 * aegis-proxy — the production backend (spec §4). Hono HTTP + WebSocket
 * server wiring: durable SQLite persistence, CoinGecko risk engine +
 * Ed25519 attestations, co-sign relay, and strict typed routes.
 */

import { openDatabase, listAuditEvents } from './db'
import { CoingeckoClient, CoingeckoStream } from './coingecko'
import { RiskEngine } from './riskEngine'
import { CoSignRelay } from './coSignRelay'
import { createRoutes } from './routes'
import { SolanaReader } from './solanaReader'
import { createRateLimiter } from './rateLimiter'

interface Env {
  COINGECKO_API_KEY?: string
  ORACLE_SECRET_KEY?: string
  DATABASE_URL?: string
  SOLANA_RPC?: string
  PORT?: string
  DEVNET_SAFE_MINT?: string
  DEVNET_RISKY_MINT?: string
  MAINNET_SAFE_PROXY_MINT?: string
  MAINNET_RISKY_PROXY_MINT?: string
  FCM_JSON?: string
}

const env = process.env as Env

function requireOracleKey(): Uint8Array {
  const raw = env.ORACLE_SECRET_KEY
  if (!raw) throw new Error('ORACLE_SECRET_KEY is not set — generate one with scripts/gen-oracle-key.mjs')
  const decoded = Uint8Array.from(Buffer.from(raw, 'base64'))
  if (decoded.length !== 64) {
    throw new Error('ORACLE_SECRET_KEY must be base64 of a 64-byte tweetnacl Ed25519 secret key')
  }
  return decoded
}

const databaseUrl = env.DATABASE_URL ?? './data/aegis.sqlite'
const db = openDatabase(databaseUrl)

const cg = new CoingeckoClient({
  apiKey: env.COINGECKO_API_KEY ? env.COINGECKO_API_KEY.trim() : undefined,
})

const riskEngine = new RiskEngine(cg, requireOracleKey(), {
  devnetSafeMint: env.DEVNET_SAFE_MINT,
  devnetRiskyMint: env.DEVNET_RISKY_MINT,
  mainnetSafeMint: env.MAINNET_SAFE_PROXY_MINT ?? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  mainnetRiskyMint: env.MAINNET_RISKY_PROXY_MINT,
})

const solana = new SolanaReader(env.SOLANA_RPC ?? 'https://api.devnet.solana.com')

const httpServer = createServer()
const wss = new WebSocketServer({ server: httpServer, path: '/ws' })
const push = new (class extends (await import('./coSignRelay')).MultiPushSender {})()
void push

const relay = new CoSignRelay(wss, new (await import('./coSignRelay')).MultiPushSender(env.FCM_JSON))

const rateLimiter = createRateLimiter()

const app = new Hono()
createRoutes(app, { db, cg, riskEngine, relay, solana, rateLimiter })

// Live CoinGecko price stream → relayed to connected app clients.
const stream = new CoingeckoStream((mint, priceUsd) => relay.priceUpdate(mint, priceUsd), {
  apiKey: env.COINGECKO_API_KEY,
})
stream.start()

// Periodic housekeeping: expire stale co-sign challenges.
setInterval(() => {
  const { expireStaleCoSigns } = require('./db') as typeof import('./db')
  const expired = expireStaleCoSigns()
  if (expired > 0) {
    const stale = db.prepare(`SELECT id FROM cosign_requests WHERE status='EXPIRED' ORDER BY updated_at DESC LIMIT ?`).all(expired) as Array<{ id: string }>
    for (const row of stale) relay.expired(row.id)
  }
}, 10_000).unref()

app.get('/', (c) =>
  c.json({
    service: 'aegis-proxy',
    version: '1.0.0',
    coingecko: cg.usingProApi ? 'pro-api' : 'public-api',
    oracle: riskEngine.oraclePublicKeyBase58,
  }),
)

httpServer.on('request', (req, res) => {
  void serve({
    fetch: app.fetch,
  })(req as never, res as never, () => undefined)
})

const port = Number(env.PORT ?? 8080)
httpServer.listen(port, () => {
  console.log(`aegis-proxy listening on :${port}`)
  console.log(`  oracle: ${riskEngine.oraclePublicKeyBase58}`)
  console.log(`  rpc:    ${env.SOLANA_RPC ?? 'https://api.devnet.solana.com'}`)
  console.log(`  coingecko: ${cg.usingProApi ? 'pro-api (analyst)' : 'public-api'}`)
  console.log(`  stream: ${stream.running ? 'connected' : 'idle (no ws creds configured)'}`)
})

// Convenience: expose the audit timeline reader for tests.
void listAuditEvents

export { app, wss }
