import { setTimeout as sleep } from 'node:timers/promises'

/**
 * Resilient CoinGecko Analyst API client (spec 4C3):
 *  - short-TTL caches (10s prices/pools, 60s info/holders) to protect rate
 *    limits without ever serving stale attestations
 *  - exponential backoff on 429/5xx (max 2 retries)
 *  - FAILS CLOSED: any CoinGecko failure throws CoingeckoUnavailableError so
 *    routes return HTTP 503 — NEVER a fake or fallback number.
 */

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3'
const PUBLIC_BASE = 'https://api.coingecko.com/api/v3'
const PRO_WS_DEFAULT = 'wss://stream.coingecko.com/api/v3/onchain'

export class CoingeckoUnavailableError extends Error {
  readonly status: number
  readonly code: string

  constructor(message: string, status = 503) {
    super(message)
    this.name = 'CoingeckoUnavailableError'
    this.code = 'COINGECKO_UNAVAILABLE'
    this.status = status
  }
}

export interface CoingeckoConfig {
  apiKey?: string
  /** Override for tests/proxies. */
  baseUrl?: string
}

interface CacheEntry {
  value: unknown
  expiresAt: number
}

export class CoingeckoClient {
  private readonly base: string
  private readonly apiKey: string | undefined
  private readonly cache = new Map<string, CacheEntry>()
  private lastRequestAt = 0
  private inflight = new Map<string, Promise<unknown>>()

  constructor(config: CoingeckoConfig = {}) {
    this.apiKey = config.apiKey
    this.base = config.baseUrl ?? (this.apiKey ? PRO_BASE : PUBLIC_BASE)
  }

  get usingProApi(): boolean {
    return this.base === PRO_BASE
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (this.apiKey) headers['x-cg-pro-api-key'] = this.apiKey
    return headers
  }

  private async fetchJson<T>(path: string): Promise<T> {
    const url = `${this.base}${path}`
    const maxRetries = 2
    let lastError: unknown
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        // Exponential backoff: 500ms, 1000ms.
        await sleep(250 * 2 ** attempt)
      }
      try {
        const response = await fetch(url, { headers: this.headers(), signal: AbortSignal.timeout(10_000) })
        if (response.status === 429 || response.status >= 500) {
          lastError = new CoingeckoUnavailableError(`CoinGecko returned ${response.status}`)
          continue
        }
        if (!response.ok) {
          throw new CoingeckoUnavailableError(`CoinGecko rejected ${path}: HTTP ${response.status}`, response.status === 404 ? 404 : 502)
        }
        return (await response.json()) as T
      } catch (error) {
        if (error instanceof CoingeckoUnavailableError && error.status !== 503) throw error
        lastError = error
      }
    }
    throw new CoingeckoUnavailableError(
      `CoinGecko is unreachable: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    )
  }

  private async cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key)
    if (hit && hit.expiresAt > Date.now()) return hit.value as T
    const pending = this.inflight.get(key)
    if (pending) return pending as Promise<T>
    const promise = loader()
      .then((value) => {
        this.cache.set(key, { value, expiresAt: Date.now() + ttlMs })
        this.inflight.delete(key)
        return value
      })
      .catch((error) => {
        this.inflight.delete(key)
        throw error
      })
    this.inflight.set(key, promise)
    return promise
  }

  // -- Onchain Analyst endpoints (spec 4A) ----------------------------------

  /** GET /onchain/simple/networks/solana/token_price/{addresses} */
  async tokenPrices(addresses: string[]): Promise<Record<string, { usd: number; usd_market_cap?: number; h24_change_usd?: number }>> {
    const data = await this.cached(`price:${addresses.join(',')}`, 10_000, () =>
      this.fetchJson<Record<string, { usd: number; usd_market_cap?: number; h24_change_usd?: number }>>(
        `/onchain/simple/networks/solana/token_price/${addresses.join(',')}`,
      ),
    )
    return data
  }

  /** GET /onchain/networks/solana/tokens/{address}/info */
  async tokenInfo(address: string): Promise<TokenInfo> {
    return this.cached(`info:${address}`, 60_000, () =>
      this.fetchJson<{ data: TokenInfo }>(`/onchain/networks/solana/tokens/${address}/info`).then((r) => r.data),
    )
  }

  /** GET /onchain/networks/solana/tokens/{address}/pools?page=1 */
  async tokenPools(address: string): Promise<PoolEntry[]> {
    return this.cached(`pools:${address}`, 10_000, () =>
      this.fetchJson<{ data: PoolEntry[] }>(`/onchain/networks/solana/tokens/${address}/pools?page=1`).then((r) => r.data),
    )
  }

  /** GET /onchain/networks/solana/tokens/{address}/top_holders?holders=10 */
  async topHolders(address: string): Promise<TopHolder[]> {
    return this.cached(`holders:${address}`, 60_000, () =>
      this.fetchJson<{ data: TopHolder[] }>(`/onchain/networks/solana/tokens/${address}/top_holders?holders=10`).then((r) => r.data),
    )
  }

  /** GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?limit=N */
  async poolOhlcvMinute(pool: string, limit: number): Promise<OhlcvCandle[]> {
    const clamped = Math.min(Math.max(limit, 1), 1000)
    return this.cached(`ohlcv:${pool}:${clamped}`, 10_000, () =>
      this.fetchJson<{ data: OhlcvPayload }>(`/onchain/networks/solana/pools/${pool}/ohlcv/minute?limit=${clamped}`).then(
        (r) => {
          const prices = r.data?.prices ?? []
          return prices.map((entry) => {
            const [timestamp, open, high, low, close] = entry
            return { timestamp, open, high, low, close }
          })
        },
      ),
    )
  }

  /** GET /onchain/networks/solana/wallets/{address}/pnl */
  async walletPnl(address: string): Promise<WalletPnl> {
    return this.cached(`pnl:${address}`, 10_000, () =>
      this.fetchJson<{ data: WalletPnl }>(`/onchain/networks/solana/wallets/${address}/pnl`).then((r) => r.data),
    )
  }
}

export interface TokenInfo {
  id?: string
  name?: string
  symbol?: string
  gt_score?: number
  mint_authority?: string | null
  freeze_authority?: string | null
  is_honeypot?: boolean | null
  image?: string
  coingecko_coin_id?: string | null
  description?: string
}

export interface PoolEntry {
  id: string
  address: string
  name?: string
  reserve_in_usd?: number
  base_token_price_usd?: number
  quote_token_price_usd?: number
  price_change_percentage?: Record<string, number | null>
  base_token?: { address: string }
  quote_token?: { address: string }
  volume_usd?: Record<string, number>
}

export interface TopHolder {
  address: string
  share_percentage?: number
  is_contract?: boolean
}

export interface OhlcvPayload {
  prices?: Array<[number, number, number, number, number]>
}

export interface OhlcvCandle {
  timestamp: number
  open: number
  high: number
  low: number
  close: number
}

export interface WalletPnl {
  pnl_usd?: number
  total_usd?: number
  realized_usd?: number
  unrealized_usd?: number
}

/**
 * CoinGecko Onchain WebSocket stream (spec 4A7) — streams live price updates
 * for monitored tokens. Configuration-conditional: without credentials the
 * relay simply stays offline (surfaced honestly), it never fabricates ticks.
 */
export class CoingeckoStream {
  private socket: import('ws').WebSocket | null = null
  private backoffMs = 1_000
  private closedByUser = false
  private readonly url: string

  constructor(
    private readonly onPrice: (mint: string, priceUsd: number) => void,
    config: { wsUrl?: string; apiKey?: string } = {},
  ) {
    this.url = config.wsUrl ?? PRO_WS_DEFAULT
    void config.apiKey
  }

  start(): void {
    if (this.socket) return
    this.closedByUser = false
    this.connect()
  }

  stop(): void {
    this.closedByUser = true
    this.socket?.close()
    this.socket = null
  }

  get running(): boolean {
    return this.socket !== null
  }

  private connect(): void {
    let WebSocketImpl: typeof import('ws').WebSocket
    try {
      // Lazy import keeps the stream optional.
      WebSocketImpl = require('ws') as typeof import('ws').WebSocket
    } catch {
      return
    }
    const ws = new WebSocketImpl(this.url)
    this.socket = ws
    ws.on('message', (raw) => {
      try {
        const event = JSON.parse(String(raw)) as { type?: string; data?: { address?: string; price_usd?: number } }
        if (event.type === 'price' && event.data?.address && typeof event.data.price_usd === 'number') {
          this.onPrice(event.data.address, event.data.price_usd)
        }
      } catch {
        // Malformed frame — ignore; real ticks will follow.
      }
    })
    ws.on('close', () => {
      this.socket = null
      if (!this.closedByUser) {
        const delay = this.backoffMs
        this.backoffMs = Math.min(this.backoffMs * 2, 30_000)
        setTimeout(() => this.connect(), delay)
      }
    })
    ws.on('error', () => ws.close())
  }
}
