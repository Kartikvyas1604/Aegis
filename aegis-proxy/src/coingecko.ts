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
const PRO_WS_DEFAULT = 'wss://stream.coingecko.com/v1'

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
  // All shapes below verified against the live pro-api (data.attributes
  // JSON:API envelopes; numeric fields arrive as strings).

  /** GET /onchain/simple/networks/solana/token_price/{addresses}
   * Falls back to GET /simple/token_price/solana when the onchain endpoint
   * returns null/missing for a mint (e.g. USDC). */
  async tokenPrices(addresses: string[]): Promise<Record<string, { usd: number; usd_market_cap?: number; h24_change_usd?: number }>> {
    if (addresses.length === 0) return {}
    return this.cached(`price:${addresses.join(',')}`, 10_000, async () => {
      const data = await this.fetchJson<{ data: { attributes: { token_prices?: Record<string, string | null> } } }>(
        `/onchain/simple/networks/solana/token_price/${addresses.join(',')}`,
      )
      const prices: Record<string, { usd: number; usd_market_cap?: number; h24_change_usd?: number }> = {}
      for (const [mint, value] of Object.entries(data.data?.attributes?.token_prices ?? {})) {
        if (value == null || value === '') continue
        const usd = Number(value)
        if (Number.isFinite(usd) && usd > 0) prices[mint] = { usd }
      }
      const missing = addresses.filter((mint) => prices[mint] == null)
      if (missing.length > 0) {
        try {
          const fallback = await this.fetchJson<Record<string, { usd?: number | string | null }>>(
            `/simple/token_price/solana?contract_addresses=${missing.join(',')}&vs_currencies=usd`,
          )
          for (const mint of missing) {
            const raw = fallback[mint]?.usd
            if (raw == null || raw === '') continue
            const usd = Number(raw)
            if (Number.isFinite(usd) && usd > 0) prices[mint] = { usd }
          }
        } catch {
          // Keep whatever valid prices the primary endpoint returned; callers fail closed on missing mints.
        }
      }
      return prices
    })
  }

  /** GET /onchain/networks/solana/tokens/{address}/info */
  async tokenInfo(address: string): Promise<TokenInfo> {
    return this.cached(`info:${address}`, 60_000, () =>
      this.fetchJson<{ data: { attributes: TokenInfo } }>(`/onchain/networks/solana/tokens/${address}/info`).then(
        (r) => r.data.attributes,
      ),
    )
  }

  /** GET /onchain/networks/solana/tokens/{address}/pools?page=1 */
  async tokenPools(address: string): Promise<PoolEntry[]> {
    return this.cached(`pools:${address}`, 10_000, () =>
      this.fetchJson<{ data: Array<{ attributes: PoolEntry }> }>(`/onchain/networks/solana/tokens/${address}/pools?page=1`).then(
        (r) => r.data.map((p) => p.attributes),
      ),
    )
  }

  /** GET /onchain/networks/solana/tokens/{address}/top_holders?holders=10 */
  async topHolders(address: string): Promise<TopHolder[]> {
    return this.cached(`holders:${address}`, 60_000, () =>
      this.fetchJson<{ data: { attributes: { holders: TopHolder[] } } }>(`/onchain/networks/solana/tokens/${address}/top_holders?holders=10`).then(
        (r) => r.data.attributes.holders ?? [],
      ),
    )
  }

  /** GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?limit=N */
  async poolOhlcvMinute(pool: string, limit: number): Promise<OhlcvCandle[]> {
    const clamped = Math.min(Math.max(limit, 1), 1000)
    return this.cached(`ohlcv:${pool}:${clamped}`, 10_000, () =>
      this.fetchJson<{ data: { attributes: { ohlcv_list?: Array<[number, number, number, number, number, number?]> } } }>(
        `/onchain/networks/solana/pools/${pool}/ohlcv/minute?limit=${clamped}`,
      ).then((r) =>
        (r.data.attributes.ohlcv_list ?? []).map((entry) => ({
          timestamp: entry[0],
          open: entry[1],
          high: entry[2],
          low: entry[3],
          close: entry[4],
        })),
      ),
    )
  }

  /** GET /onchain/networks/solana/wallets/{address}/pnl */
  async walletPnl(address: string): Promise<WalletPnl> {
    return this.cached(`pnl:${address}`, 10_000, () =>
      this.fetchJson<{ data: { attributes: WalletPnl } }>(`/onchain/networks/solana/wallets/${address}/pnl`).then(
        (r) => r.data.attributes,
      ),
    )
  }
}

export interface TokenInfo {
  address?: string
  name?: string
  symbol?: string
  /** 'yes' | 'no' | 'unknown' on the live API. */
  mint_authority?: string | null
  /** 'yes' | 'no' | 'unknown' on the live API. */
  freeze_authority?: string | null
  /** 'yes' | 'no' | 'unknown' on the live API. */
  is_honeypot?: string | boolean | null
  gt_score?: number | string
  image_url?: string
  coingecko_coin_id?: string | null
}

export interface PoolEntry {
  id?: string
  address?: string
  name?: string
  /** String-encoded decimal on the live API. */
  reserve_in_usd?: number | string
  base_token_price_usd?: number | string
  quote_token_price_usd?: number | string
  price_change_percentage?: Record<string, number | null>
  volume_usd?: Record<string, number | string>
}

export interface TopHolder {
  rank?: number
  address?: string
  /** String-encoded percent share on the live API. */
  percentage?: number | string
  amount?: string
  value?: string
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
  private readonly apiKey: string | undefined
  private readonly tokens: string[]

  constructor(
    private readonly onPrice: (mint: string, priceUsd: number) => void,
    config: { wsUrl?: string; apiKey?: string; tokens?: string[] } = {},
  ) {
    this.url = config.wsUrl ?? PRO_WS_DEFAULT
    this.apiKey = config.apiKey
    this.tokens = config.tokens ?? []
  }

  start(): void {
    if (this.socket || !this.apiKey) return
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
    // Auth: CoinGecko Pro WebSocket accepts x_cg_pro_api_key query param.
    let url = this.url
    if (this.apiKey && !url.includes('x_cg_pro_api_key=')) {
      url += (url.includes('?') ? '&' : '?') + `x_cg_pro_api_key=${encodeURIComponent(this.apiKey)}`
    }
    const ws = new WebSocketImpl(url)
    this.socket = ws
    const channelId = JSON.stringify({ channel: 'OnchainSimpleTokenPrice' })
    ws.on('open', () => {
      this.backoffMs = 1_000
      ws.send(JSON.stringify({ command: 'subscribe', identifier: channelId }))
      if (this.tokens.length > 0) {
        ws.send(
          JSON.stringify({
            command: 'message',
            identifier: channelId,
            data: JSON.stringify({
              'network_id:token_addresses': this.tokens.map((mint) => `solana:${mint}`),
              action: 'set_tokens',
            }),
          }),
        )
      }
    })
    ws.on('message', (raw) => {
      try {
        const event = JSON.parse(String(raw)) as {
          type?: string
          ta?: string
          p?: number | string
          data?: { address?: string; price_usd?: number }
        }
        if (event.ta && event.p != null) {
          const priceUsd = Number(event.p)
          if (Number.isFinite(priceUsd)) this.onPrice(event.ta, priceUsd)
        } else if (event.type === 'price' && event.data?.address && typeof event.data.price_usd === 'number') {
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
