import { getExpoPublicEnvVariable } from '../utils/env'
import type {
  ActivityEvent,
  CoSignChallenge,
  CoSignStatus,
  OhlcvPoint,
  ProxyErrorBody,
  RiskReport,
  VaultSummary,
} from './types'

/**
 * The ONLY network dependency of the app besides Solana RPC: aegis-proxy
 * (spec §1: api/proxyClient.ts). Real fetch with timeouts, strict types,
 * real errors — on failure callers show an error state, never fake data
 * (zero-simulation mandate).
 */

export interface ProxyConfig {
  baseUrl: string
}

export class ProxyApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ProxyApiError'
    this.status = status
    this.code = code
  }
}

export class ProxyNotConfiguredError extends Error {
  constructor() {
    super('EXPO_PUBLIC_PROXY_URL is not set. Point the app at a running aegis-proxy instance.')
    this.name = 'ProxyNotConfiguredError'
  }
}

const DEFAULT_TIMEOUT_MS = 10_000

/**
 * Proxy discovery — connectivity is ENVIRONMENT-DEPENDENT:
 *   - emulator: 10.0.2.2 = host loopback (always works, no adb needed)
 *   - device + `adb reverse`: localhost:8080 (reverses drop on reconnect!)
 *   - device on the same Wi-Fi: the host's LAN IP (no adb at all)
 *
 * The client probes each candidate (fast /health, 2s timeout) and caches the
 * first responder in memory. A cached winner is re-validated lazily; if it
 * goes dark the probe re-runs. Honest failure: all candidates down → the
 * caller's error state (never fake data).
 */
let resolvedBaseUrl: string | null = null

function proxyCandidates(): string[] {
  const candidates: string[] = []
  const primary = getExpoPublicEnvVariable('EXPO_PUBLIC_PROXY_URL')
  if (primary) candidates.push(primary)
  const lan = getExpoPublicEnvVariable('EXPO_PUBLIC_PROXY_LAN_URL')
  if (lan) candidates.push(lan)
  // USB device with `adb reverse tcp:8080 tcp:8080`: localhost on the phone
  // maps to the host. (Reverses drop on device reconnect — re-run adb reverse.)
  // On an emulator this fails fast (nothing listens there) and is harmless.
  candidates.push('http://localhost:8080')
  // The emulator alias ALWAYS works from an emulator — try it last as a
  // universal fallback even when unset.
  candidates.push('http://10.0.2.2:8080')
  return candidates
    .filter((c, i, arr) => c.length > 0 && arr.indexOf(c) === i)
    .map((c) => c.replace(/\/$/, ''))
}

async function probe(baseUrl: string): Promise<boolean> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2_000)
    const response = await fetch(`${baseUrl}/health`, { signal: controller.signal })
    clearTimeout(timer)
    const body = (await response.json()) as { ok?: boolean }
    return response.ok && body.ok === true
  } catch {
    return false
  }
}

/** Resolves the live proxy base URL — probes candidates, caches the winner. */
export async function resolveProxyBaseUrl(): Promise<string> {
  if (resolvedBaseUrl) {
    if (await probe(resolvedBaseUrl)) return resolvedBaseUrl
    resolvedBaseUrl = null // cached winner went dark — re-probe
  }
  for (const candidate of proxyCandidates()) {
    if (await probe(candidate)) {
      resolvedBaseUrl = candidate
      return candidate
    }
  }
  throw new ProxyNotConfiguredError()
}

/** Synchronous view of the resolved base URL (null before discovery). */
export function proxyBaseUrl(): string {
  const url = getExpoPublicEnvVariable('EXPO_PUBLIC_PROXY_URL')
  if (!url || url.length === 0) throw new ProxyNotConfiguredError()
  return url.replace(/\/$/, '')
}

async function request<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  // Resolve the live base URL: the env primary when reachable, else probe the
  // candidates (LAN IP, emulator alias). This is what makes the SAME build
  // work on an emulator, a USB device with adb reverse, and a Wi-Fi device.
  const base = await (async () => {
    const primary = (() => {
      try {
        return proxyBaseUrl()
      } catch (error) {
        if (error instanceof ProxyNotConfiguredError) return null
        throw error
      }
    })()
    if (primary && (resolvedBaseUrl === primary ? await probe(primary) : await probe(primary))) {
      resolvedBaseUrl = primary
      return primary
    }
    return resolveProxyBaseUrl()
  })()
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = init
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${base}${path}`, { ...rest, signal: controller.signal })
    if (!response.ok) {
      let code = 'PROXY_ERROR'
      let message = `Proxy returned ${response.status}`
      try {
        const body = (await response.json()) as ProxyErrorBody
        if (body.error?.code) code = body.error.code
        if (body.error?.message) message = body.error.message
      } catch {
        // Non-JSON error body — keep the status-line message.
      }
      throw new ProxyApiError(response.status, code, message)
    }
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof ProxyApiError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ProxyApiError(0, 'TIMEOUT', 'The proxy did not respond in time.')
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export const proxyClient = {
  /** Live CoinGecko risk breakdown for one mint. */
  tokenRisk(mint: string): Promise<RiskReport> {
    return request<RiskReport>(`/api/token-risk?mint=${encodeURIComponent(mint)}`)
  },

  /** Real OHLCV candles (minute) for the sparkline. */
  ohlcv(mint: string, limit = 24): Promise<OhlcvPoint[]> {
    return request<OhlcvPoint[]>(`/api/ohlcv?mint=${encodeURIComponent(mint)}&limit=${limit}`)
  },

  /** Persisted audit timeline for a vault. */
  activity(vaultPubkey: string, limit = 50): Promise<ActivityEvent[]> {
    return request<ActivityEvent[]>(`/api/activity?vault=${encodeURIComponent(vaultPubkey)}&limit=${limit}`)
  },

  /** Submit a hardware P-256 co-signature for a pending challenge. */
  submitCosign(input: { id: string; secp256r1SigHex: string; hardwarePubkeyHex: string }): Promise<{ status: CoSignStatus }> {
    return request<{ status: CoSignStatus }>('/api/cosign/submit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  },

  /** Reject an attack — stops the agent's retry loop immediately. */
  rejectCosign(id: string): Promise<{ status: CoSignStatus }> {
    return request<{ status: CoSignStatus }>('/api/cosign/reject', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    })
  },

  /**
   * Challenges awaiting a hardware verdict for this vault — fetched on mount
   * and on every AppState foreground, so a co-sign that arrived while the
   * app was locked/backgrounded still pops the modal (WS is transport-luck;
   * the DB is the truth).
   */
  listPendingCosigns(vaultPubkey: string): Promise<CoSignChallenge[]> {
    return request<CoSignChallenge[]>(`/api/cosign/pending?vault=${encodeURIComponent(vaultPubkey)}`)
  },

  /** "Trigger Live Agent Trade" — fires a REAL onchain agent run (§5B4). */
  triggerAgentTrade(input: { vaultPubkey: string; tokenKind: 'safe' | 'risky' }): Promise<{ accepted: boolean }> {
    return request<{ accepted: boolean }>('/api/agent/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  },

  /** Live vault summary + CoinGecko owner PnL. */
  vaultSummary(vaultPubkey: string): Promise<VaultSummary> {
    return request<VaultSummary>(`/api/vault-summary?vault=${encodeURIComponent(vaultPubkey)}`)
  },

  /** Live agent worker connectivity from the proxy relay. */
  agentStatus(): Promise<{ online: boolean }> {
    return request<{ online: boolean }>('/api/agent/status', { timeoutMs: 5_000 })
  },

  async health(): Promise<{ ok: boolean; agentOnline?: boolean }> {
    return request<{ ok: boolean; agentOnline?: boolean }>('/health', { timeoutMs: 5_000 })
  },
}

// ---------- WebSocket (COSIGN_REQUIRED / COSIGN_EXECUTED relay) ----------

export type ProxySocketEvent =
  | { type: 'COSIGN_REQUIRED'; challenge: CoSignChallenge }
  | { type: 'COSIGN_SIGNED'; id: string }
  | { type: 'COSIGN_EXECUTED'; id: string; txSig: string }
  | { type: 'COSIGN_REJECTED'; id: string }
  | { type: 'PRICE_UPDATE'; mint: string; priceUsd: number }
  | { type: 'AGENT_STATE'; agentOnline: boolean }

type Listener = (event: ProxySocketEvent) => void

/**
 * Auto-reconnecting WebSocket to the proxy relay. Exponential backoff,
 * real connection states surfaced to the UI — never a fake "connected".
 */
export class ProxySocket {
  private ws: WebSocket | null = null
  private listeners = new Set<Listener>()
  private backoffMs = 1_000
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private closedByUser = false
  private vault: string | null

  constructor(vaultPubkey: string | null) {
    this.vault = vaultPubkey
  }

  private get vaultPubkey(): string | null {
    return this.vault
  }

  setVault(vaultPubkey: string | null) {
    if (vaultPubkey === this.vault) return
    this.vault = vaultPubkey
    // Swap the underlying socket WITHOUT latching closedByUser — that flag is
    // reserved for the user's explicit close(); here we intentionally want the
    // new socket to reconnect (the old setVault → close() → open() sequence
    // permanently killed the relay).
    this.disconnect()
    if (vaultPubkey) this.open()
  }

  on(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  open() {
    if (!this.vaultPubkey || this.ws) return
    // Async discovery first — the WS needs the reachable base (probe-backed).
    void (async () => {
      let base: string
      try {
        base = await resolveProxyBaseUrl()
      } catch {
        return // Proxy not configured — surface via data-fetch errors instead.
      }
      if (this.closedByUser || this.ws || this.vaultPubkey == null) return
      const url = `${base.replace(/^http/, 'ws')}/ws?vault=${encodeURIComponent(this.vaultPubkey)}`
      const ws = new WebSocket(url)
      this.ws = ws
    ws.onmessage = (message) => {
      try {
        const event = JSON.parse(String(message.data)) as ProxySocketEvent
        for (const listener of this.listeners) listener(event)
      } catch {
        // Malformed frame — ignore, real data will follow on the next tick.
      }
    }
    ws.onclose = () => {
      this.ws = null
      if (!this.closedByUser) this.scheduleReconnect()
    }
    ws.onerror = () => {
      ws.close()
    }
    })()
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return
    const delay = this.backoffMs
    this.backoffMs = Math.min(this.backoffMs * 2, 30_000)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.open()
    }, delay)
  }

  close() {
    this.closedByUser = true
    this.disconnect()
  }

  /** Tears the socket down without marking the user-intent flag. */
  private disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.ws?.close()
    this.ws = null
    this.backoffMs = 1_000
  }
}
