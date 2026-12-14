/**
 * AEGIS shared typed DTOs — the contract between aegis-app, aegis-proxy and
 * aegis-agent (spec v2.1 §5C: strict TypeScript everywhere, zero `any`).
 * These mirror the proxy's Zod schemas; keep both sides in step.
 */

/** Risk flag bits from the 94-byte RiskAttestation (spec §4B). */
export interface RiskFlags {
  /** bit0 — token can be minted by an authority. */
  mintable: boolean
  /** bit1 — token can be frozen by an authority. */
  freezable: boolean
  /** bit2 — honeypot detected by CoinGecko GT data. */
  honeypot: boolean
}

export type RiskLevel = 'safe' | 'review' | 'blocked'

/** Live token security + market breakdown from CoinGecko Analyst data. */
export interface RiskReport {
  tokenMint: string
  symbol: string
  /** Current USD price (live). */
  priceUsd: number
  /** 24h price change, signed percent. */
  priceChange24hPct: number
  /** Deepest pool liquidity in USD (live). */
  poolLiquidityUsd: number
  /** Top-10 holder concentration, basis points (0-10_000). */
  top10Bps: number
  gtScore: number
  flags: RiskFlags
  /** Derived human verdict from the proxy risk engine. */
  level: RiskLevel
  /** Attestation expiry (unix seconds). Attestations older than 30s fail closed. */
  expiresAtTs: number
  /** Base58 Ed25519 signature over the 94-byte attestation payload. */
  attestationSignature?: string
}

/** OHLCV candle for the native sparkline (CoinGecko onchain OHLCV). */
export interface OhlcvPoint {
  timestamp: number
  open: number
  high: number
  low: number
  close: number
}

/** Immutable onchain policy stored on the AegisVault PDA. */
export interface VaultPolicy {
  /** Max USD the agent may autonomously deploy per hour. */
  maxAutonomousUsdPerHour: number
  /** Minimum pool liquidity (USD) for autonomous swaps. */
  minPoolLiquidityUsd: number
  /** Max top-10 holder concentration, percent. */
  maxTop10HolderPct: number
  /** Reject tokens whose mint authority is still active. */
  blockMintable: boolean
  /** Reject tokens whose freeze authority is still active. */
  blockFreezable: boolean
  /** Set when a policy transaction is confirmed onchain. */
  dirty?: boolean
}

export type CoSignStatus = 'PENDING' | 'SIGNED' | 'EXECUTED' | 'REJECTED' | 'EXPIRED'

/** A bot trade blocked onchain, escalated to the phone for biometric co-sign. */
export interface CoSignChallenge {
  id: string
  vaultPubkey: string
  targetMint: string
  targetSymbol?: string
  quoteMint: string
  /** Raw token units (not human) — display divides by mint decimals. */
  amountInRaw: string
  minOutRaw: string
  /** Human-readable USD estimate of the attempt. */
  estimatedUsd: number
  nonce: string
  expiresAtTs: number
  /** Hex of the canonical 128-byte intent for Secp256r1SigVerify. */
  raw128BytesHex: string
  /** CoinGecko red flags that caused the onchain block. */
  riskReport: RiskReport
  /** Signature of the failed autonomous transaction. */
  failedTxSig: string
  status: CoSignStatus
  createdAt: string
}

/** One entry of the persisted activity timeline (proxy audit_events). */
export type ActivityMode = 'autonomous' | 'blocked' | 'cosigned' | 'manual'

export interface ActivityEvent {
  id: string
  mode: ActivityMode
  /** 'pending' | 'confirmed' | 'failed' — resolved from Solana RPC. */
  status: 'pending' | 'confirmed' | 'failed'
  txSig: string
  vaultPubkey: string
  /** "-10.00 USDC -> +412.50 TOKEN" pre-computed by the proxy. */
  balanceDelta: string
  reason?: string
  createdAt: string
}

/** REST error body from the proxy (schemas.ts contract). */
export interface ProxyErrorBody {
  error: { code: string; message: string }
}

/** Live vault summary + owner wallet PnL from CoinGecko (proxy solanaReader.ts). */
export interface VaultSummary {
  vault: string
  owner: string
  quoteBalanceRaw: string
  quoteDecimals: number
  quotePriceUsd: number
  vaultUsd: number
  hardCapPerHourRaw: string
  spentInWindowRaw: string
  windowRemainingSeconds: number
  nonce: number
  pendingSwapActive: boolean
  blockedCount: number
  ownerPnl: {
    pnlUsd: number | null
    totalUsd: number | null
    realizedUsd: number | null
    unrealizedUsd: number | null
  } | null
  updatedAt: string
}
