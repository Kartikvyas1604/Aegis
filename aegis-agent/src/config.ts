import nacl from 'tweetnacl'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'
import 'dotenv/config'

/**
 * aegis-agent config + proxy client. The agent is an UNTRUSTED executor by
 * design: the vault program proves every swap it drives, so this wallet needs
 * no special privileges — it pays fees and carries zero vault funds.
 */

export const AMM_PROGRAM_ID = envOrDefault('AMM_PROGRAM_ID', 'DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe')
export const VAULT_PROGRAM_ID = envOrDefault('VAULT_PROGRAM_ID', '3SbwCGSpQCBDMMcDi7iQNb3ET3uh7eZhb4pv62w76X5t')
export const SOLANA_RPC = envOrDefault('SOLANA_RPC', 'https://api.devnet.solana.com')
export const PROXY_URL = envOrDefault('PROXY_URL', 'http://localhost:8080')
export const TRADE_AMOUNT = BigInt(process.env.AGENT_TRADE_AMOUNT ?? '1000000')
export const SLIPPAGE_BPS = BigInt(process.env.AGENT_SLIPPAGE_BPS ?? '100')

function envOrDefault(name: string, fallback: string): string {
  const value = process.env[name]
  return value && value.trim().length > 0 ? value.trim() : fallback
}

export class AgentNotConfiguredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AgentNotConfiguredError'
  }
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BASE58_MAP: Record<string, number> = {}
for (let i = 0; i < BASE58_ALPHABET.length; i++) {
  const char = BASE58_ALPHABET[i]
  if (char !== undefined) BASE58_MAP[char] = i
}

export function base58Decode(value: string): Uint8Array {
  const bytes: number[] = [0]
  for (const char of value) {
    const digit = BASE58_MAP[char]
    if (digit === undefined) throw new Error(`Invalid base58 character: ${char}`)
    let carry = digit
    for (let i = 0; i < bytes.length; i++) {
      const current = bytes[i] ?? 0
      const total = current * 58 + carry
      bytes[i] = total & 0xff
      carry = Math.floor(total / 256)
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry = Math.floor(carry / 256)
    }
  }
  for (const char of value) {
    if (char === '1') bytes.push(0)
    else break
  }
  return new Uint8Array(bytes.reverse())
}

export function base58Encode(bytes: Uint8Array): string {
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      const digit = digits[i] ?? 0
      carry += digit << 8
      digits[i] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }
  let out = ''
  for (const byte of bytes) {
    if (byte === 0) out += '1'
    else break
  }
  for (let i = digits.length - 1; i >= 0; i--) out += BASE58_ALPHABET[digits[i] ?? 0]
  return out
}

/** The agent fee-payer keypair (tweetnacl shape: seed || publicKey). */
export function loadAgentKeypair(): nacl.SignKeyPair {
  const raw = process.env.AGENT_SECRET_KEY
  if (!raw) {
    throw new AgentNotConfiguredError(
      'AGENT_SECRET_KEY is not set. Generate + fund one on devnet: solana-keygen new -o agent.json && solana airdrop 1 <pubkey>',
    )
  }
  const trimmed = raw.trim()
  let secret: Uint8Array
  if (trimmed.startsWith('[')) {
    secret = Uint8Array.from(JSON.parse(trimmed) as number[])
  } else {
    secret = base58Decode(trimmed)
  }
  if (secret.length === 32) return nacl.sign.keyPair.fromSeed(secret)
  if (secret.length === 64) return nacl.sign.keyPair.fromSecretKey(secret)
  throw new AgentNotConfiguredError('AGENT_SECRET_KEY must be 32-byte seed or 64-byte keypair (base58 or JSON array)')
}

// ---------------------------------------------------------------------------
// Proxy REST client (matches the aegis-proxy contract exactly)
// ---------------------------------------------------------------------------

export interface RiskReport {
  tokenMint: string
  symbol: string
  priceUsd: number
  priceChange24hPct: number
  poolLiquidityUsd: number
  top10Bps: number
  gtScore: number
  flags: { mintable: boolean; freezable: boolean; honeypot: boolean }
  level: string
  expiresAtTs: number
}

export interface Attestation {
  attestationHex: string
  attestationSignature: string
  oracle: string
  expiresAtTs: number
  riskReport: RiskReport
}

export class ProxyError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ProxyError'
  }
}

async function proxyFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${PROXY_URL.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
      signal: AbortSignal.timeout(15_000),
    })
  } catch (error) {
    throw new ProxyError(0, 'PROXY_UNREACHABLE', `aegis-proxy at ${PROXY_URL} is unreachable: ${error instanceof Error ? error.message : error}`)
  }
  if (!response.ok) {
    let code = 'PROXY_ERROR'
    let message = `Proxy returned ${response.status}`
    try {
      const body = (await response.json()) as { error?: { code?: string; message?: string } }
      if (body.error?.code) code = body.error.code
      if (body.error?.message) message = body.error.message
    } catch {
      // Non-JSON error body — keep the status line.
    }
    throw new ProxyError(response.status, code, message)
  }
  return (await response.json()) as T
}

export const proxy = {
  async health(): Promise<{ ok: boolean }> {
    return proxyFetch('/health')
  },
  async attest(vault: string, mint: string): Promise<Attestation> {
    return proxyFetch('/api/attest', { method: 'POST', body: JSON.stringify({ vault, mint }) })
  },
  async cosignGet(id: string): Promise<{
    id: string
    vaultPubkey: string
    targetMint: string
    quoteMint: string
    amountInRaw: string
    minOutRaw: string
    nonce: string
    expiresAtTs: number
    raw128BytesHex: string
    riskReport: RiskReport
    status: string
  }> {
    return proxyFetch(`/api/cosign/${encodeURIComponent(id)}`)
  },
  async cosignRequest(input: {
    vaultPubkey: string
    targetMint: string
    quoteMint: string
    amountInRaw: string
    minOutRaw: string
    nonce: string
    expiresAtTs: number
    raw128BytesHex: string
    failedTxSig: string
    riskReport: RiskReport
  }): Promise<{ id: string; status: string }> {
    return proxyFetch('/api/cosign/request', { method: 'POST', body: JSON.stringify(input) })
  },
  async record(input: {
    challengeId?: string
    vaultPubkey: string
    mode: 'autonomous' | 'blocked' | 'cosigned' | 'manual'
    txSig?: string
    status: 'pending' | 'confirmed' | 'failed'
    reason?: string
    balanceDelta?: string
  }): Promise<{ id: string }> {
    return proxyFetch('/api/agent/record', { method: 'POST', body: JSON.stringify(input) })
  },
  async vaultSummary(vault: string): Promise<Record<string, unknown>> {
    return proxyFetch(`/api/vault-summary?vault=${encodeURIComponent(vault)}`)
  },
}

// ---------------------------------------------------------------------------
// Agent WebSocket worker connection (AGENT_RUN + COSIGN_SIGNED events)
// ---------------------------------------------------------------------------

export interface AgentSocketEvents {
  onAgentRun: (vault: string, tokenKind: 'safe' | 'risky') => void
  onCosignSigned: (id: string, secp256r1SigHex: string, hardwarePubkeyHex: string) => void
  onCosignRejected: (id: string) => void
  onCosignExpired: (id: string) => void
}

/** Auto-reconnecting WS worker; the proxy broadcasts AGENT_RUN + co-sign events. */
export function connectAgentSocket(events: AgentSocketEvents): { close(): void; isOnline(): boolean } {
  let socket: WebSocket | null = null
  let backoffMs = 1_000
  let closedByUser = false
  let reconnectTimer: NodeJS.Timeout | null = null

  const open = (): void => {
    if (closedByUser) return
    const url = `${PROXY_URL.replace(/\/$/, '').replace(/^http/, 'ws')}/ws?role=agent`
    const ws = new WebSocket(url)
    socket = ws
    ws.on('open', () => {
      backoffMs = 1_000
      console.log('[aegis-agent] worker connected to relay — online, waiting for runs')
    })
    ws.on('message', (raw) => {
      try {
        const event = JSON.parse(String(raw)) as {
          type: string
          vault?: string
          tokenKind?: 'safe' | 'risky'
          id?: string
          secp256r1SigHex?: string
          hardwarePubkeyHex?: string
        }
        if (event.type === 'AGENT_RUN' && event.vault && event.tokenKind) {
          events.onAgentRun(event.vault, event.tokenKind)
        } else if (event.type === 'COSIGN_SIGNED' && event.id && event.secp256r1SigHex && event.hardwarePubkeyHex) {
          events.onCosignSigned(event.id, event.secp256r1SigHex, event.hardwarePubkeyHex)
        } else if (event.type === 'COSIGN_REJECTED' && event.id) {
          events.onCosignRejected(event.id)
        } else if (event.type === 'COSIGN_EXPIRED' && event.id) {
          events.onCosignExpired(event.id)
        }
      } catch {
        // Malformed frame — ignore; real events will follow.
      }
    })
    ws.on('close', () => {
      socket = null
      if (!closedByUser) {
        reconnectTimer = setTimeout(open, backoffMs)
        backoffMs = Math.min(backoffMs * 2, 30_000)
      }
    })
    ws.on('error', () => ws.close())
  }

  open()
  return {
    close: () => {
      closedByUser = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      socket?.close()
    },
    isOnline: () => socket !== null,
  }
}

/** Waits for a COSIGN_SIGNED / REJECTED / EXPIRED verdict for one challenge. */
export async function awaitCoSignVerdict(
  connect: () => { close(): void; isOnline(): boolean },
  onSigned: (sig: string, pubkey: string) => void,
  timeoutMs = 120_000,
): Promise<'signed' | 'rejected' | 'expired' | 'timeout'> {
  void connect
  void onSigned
  void timeoutMs
  void sleep
  throw new Error('replaced by inline promise wiring in bot.ts')
}
