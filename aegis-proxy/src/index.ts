import 'dotenv/config'
import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { WebSocketServer } from 'ws'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

/**
 * aegis-proxy — the production backend (spec §4): Hono HTTP + WebSocket,
 * durable SQLite persistence, CoinGecko risk engine + Ed25519 attestations,
 * the biometric co-sign relay, and strict typed routes.
 */

import { openDatabase, expireStaleCoSigns, getCoSignRequest } from './db'
import { CoingeckoClient, CoingeckoStream } from './coingecko'
import { RiskEngine, buildMainnetToDevnetMap, type MintMapping } from './riskEngine'
import { CoSignRelay, MultiPushSender } from './coSignRelay'
import { createRoutes } from './routes'
import { SolanaReader } from './solanaReader'
import { createRateLimiter } from './rateLimiter'

function readEnv(name: string): string | undefined {
  const value = process.env[name]
  return value && value.trim().length > 0 ? value.trim() : undefined
}

function requireOracleKey(): Uint8Array {
  const raw = readEnv('ORACLE_SECRET_KEY')
  if (!raw) throw new Error('ORACLE_SECRET_KEY is not set — generate one with scripts/gen-oracle-key.mjs')
  const decoded = Uint8Array.from(Buffer.from(raw, 'base64'))
  if (decoded.length !== 64) {
    throw new Error('ORACLE_SECRET_KEY must be base64 of a 64-byte tweetnacl Ed25519 secret key')
  }
  return decoded
}

const databaseUrl = readEnv('DATABASE_URL') ?? './data/aegis.sqlite'
const db = openDatabase(databaseUrl)

const cg = new CoingeckoClient({ apiKey: readEnv('COINGECKO_API_KEY') })

const mintMapping: MintMapping = {
  devnetSafeMint: readEnv('DEVNET_SAFE_MINT'),
  devnetRiskyMint: readEnv('DEVNET_RISKY_MINT'),
  devnetSafeTargetMint: readEnv('DEVNET_SAFE_TARGET_MINT'),
  mainnetSafeMint: readEnv('MAINNET_SAFE_PROXY_MINT') ?? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  mainnetRiskyMint: readEnv('MAINNET_RISKY_PROXY_MINT'),
  mainnetSafeTargetMint: readEnv('MAINNET_SAFE_TARGET_PROXY_MINT'),
}

const riskEngine = new RiskEngine(cg, requireOracleKey(), mintMapping)
const mainnetToDevnet = buildMainnetToDevnetMap(mintMapping)

const solana = new SolanaReader(readEnv('SOLANA_RPC') ?? 'https://api.devnet.solana.com')

// HTTP + WebSocket share one server so /ws rides the same port. The Hono
// adapter calls our factory with (serverOptions, requestListener) — the
// factory MUST construct the real server so HTTP requests reach the router.
const wss = new WebSocketServer({ noServer: true })
const relay = new CoSignRelay(wss, new MultiPushSender(readEnv('FCM_JSON')))

function makeHttpServer(
  serverOptions: import('node:http').ServerOptions,
  requestListener?: import('node:http').RequestListener,
): import('node:http').Server {
  const server = createServer(serverOptions, requestListener)
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname !== '/ws') {
      socket.destroy()
      return
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      // The relay reads vault/role from the request query params.
      wss.emit('connection', ws, request)
    })
  })
  return server
}

const rateLimiter = createRateLimiter({ maxPerMinute: 240 })

const app = new Hono()
createRoutes(app, { cg, riskEngine, relay, solana, rateLimiter })

// Live CoinGecko price stream → relayed to connected app clients. Without
// stream credentials this stays idle and says so — it never fakes ticks.
const monitoredTokens = [
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  readEnv('MAINNET_RISKY_PROXY_MINT'),
  readEnv('MAINNET_SAFE_TARGET_PROXY_MINT'),
].filter((v): v is string => Boolean(v))

const stream = new CoingeckoStream(
  (mint, priceUsd) => {
    relay.priceUpdate(mint, priceUsd)
    for (const devnetMint of mainnetToDevnet.get(mint) ?? []) {
      relay.priceUpdate(devnetMint, priceUsd)
    }
  },
  {
    apiKey: readEnv('COINGECKO_API_KEY'),
    tokens: [...new Set(monitoredTokens)],
  },
)
stream.start()

// Housekeeping: expire stale co-sign challenges and surface it on the feed.
setInterval(() => {
  const before = new Date().toISOString()
  const changed = expireStaleCoSigns()
  if (changed > 0) {
    const rows = db
      .prepare(`SELECT id FROM cosign_requests WHERE status='EXPIRED' AND updated_at >= ?`)
      .all(before) as Array<{ id: string }>
    for (const row of rows) {
      const full = getCoSignRequest(row.id)
      if (full) relay.expired(row.id)
    }
  }
}, 10_000).unref()

// Identity icon for wallet connect sheets (MWA AppIdentity.icon).
app.get('/identity-icon.png', (c) => {
  const candidates = [
    new URL('../assets/identity-icon.png', import.meta.url).pathname,
    new URL('../../assets/images/icon.png', import.meta.url).pathname,
  ]
  for (const iconPath of candidates) {
    try {
      const icon = readFileSync(iconPath)
      return new Response(new Uint8Array(icon), {
        headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
      })
    } catch {
      // try next path
    }
  }
  return c.json({ error: { code: 'ICON_MISSING', message: 'identity icon not found' } }, 404)
})

app.get('/', (c) =>
  c.json({
    service: 'aegis-proxy',
    version: '1.0.0',
    coingecko: cg.usingProApi ? 'pro-api (analyst)' : 'public-api',
    oracle: riskEngine.oraclePublicKeyBase58,
  }),
)

serve(
  {
    fetch: app.fetch,
    // The @hono/node-server type says createServer() takes no args, but the
    // runtime calls it with (serverOptions, requestListener) — handled in
    // makeHttpServer above.
    createServer: makeHttpServer as never,
    port: Number(readEnv('PORT') ?? 8080),
    overrideGlobalObjects: false,
  },
  (info) => {
    console.log(`aegis-proxy listening on :${info.port}`)
    console.log(`  oracle:     ${riskEngine.oraclePublicKeyBase58}`)
    console.log(`  rpc:        ${readEnv('SOLANA_RPC') ?? 'https://api.devnet.solana.com'}`)
    console.log(`  coingecko:  ${cg.usingProApi ? 'pro-api (analyst)' : 'public-api'}`)
    console.log(`  price ws:   ${stream.running ? 'connected' : 'idle (no stream credentials configured)'}`)
  },
)

export { app, wss }
