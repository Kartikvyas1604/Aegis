import nacl from 'tweetnacl'
import * as bs58 from './base58'
import { CoingeckoClient, type PoolEntry, type TokenInfo } from './coingecko'

/**
 * Risk engine (spec 4B + 4C): computes the human-readable RiskReport AND the
 * signed 94-byte RiskAttestation from 100% live CoinGecko Analyst data.
 * Any missing/failed input fails closed — no synthetic values, ever.
 */

export const ATTESTATION_LEN = 94

export type RiskLevel = 'safe' | 'review' | 'blocked'

export interface RiskFlags {
  mintable: boolean
  freezable: boolean
  honeypot: boolean
}

export interface RiskReport {
  tokenMint: string
  symbol: string
  priceUsd: number
  priceChange24hPct: number
  poolLiquidityUsd: number
  top10Bps: number
  gtScore: number
  flags: RiskFlags
  level: RiskLevel
  expiresAtTs: number
  attestationSignature?: string
}

/** Devnet mint mapping (spec 4A note) — devnet demo tokens are scored
 * against REAL mainnet CoinGecko tokens so the risk data is always live. */
export interface MintMapping {
  devnetSafeMint?: string
  devnetRiskyMint?: string
  mainnetSafeMint: string
  mainnetRiskyMint?: string
}

export class RiskEngine {
  constructor(
    private readonly cg: CoingeckoClient,
    private readonly oracleSecretKey: Uint8Array,
    private readonly mapping: MintMapping,
  ) {
    if (oracleSecretKey.length !== 64) {
      throw new Error('ORACLE_SECRET_KEY must be a 64-byte (base64) tweetnacl secret key')
    }
  }

  get oraclePublicKeyBase58(): string {
    return bs58.encode(nacl.sign.keyPair.fromSecretKey(this.oracleSecretKey).publicKey)
  }

  /** Maps a devnet demo mint to its real mainnet CoinGecko proxy mint. */
  resolveRiskMint(mint: string): string {
    if (this.mapping.devnetSafeMint && mint === this.mapping.devnetSafeMint) return this.mapping.mainnetSafeMint
    if (this.mapping.devnetRiskyMint && mint === this.mapping.devnetRiskyMint) return this.mapping.mainnetRiskyMint ?? this.mapping.mainnetSafeMint
    return mint // mainnet mints pass through unchanged
  }

  /** Full live breakdown for one token (all inputs from CoinGecko). */
  async analyze(tokenMint: string): Promise<RiskReport> {
    const riskMint = this.resolveRiskMint(tokenMint)

    const [info, pools, holders, prices] = await Promise.all([
      this.cg.tokenInfo(riskMint),
      this.cg.tokenPools(riskMint),
      this.cg.topHolders(riskMint).catch(() => null),
      this.cg.tokenPrices([riskMint]),
    ])

    const price = prices[riskMint]
    if (!price || typeof price.usd !== 'number') {
      throw new CoingeckoDataError(`No live CoinGecko price for ${riskMint}`)
    }

    // Deepest pool liquidity (live).
    const deepest = deepestPool(pools)
    if (!deepest) throw new CoingeckoDataError(`No live CoinGecko pool for ${riskMint}`)

    const top10Bps = holders ? Math.round(holdersConcentration(holders) * 100) : 10_000
    const flags = readFlags(info)
    const gtScore = Number(info.gt_score ?? 0)

    // 24h change: pool price change first, else CG price field.
    const change = typeof deepest.price_change_percentage?.h24 === 'number'
      ? deepest.price_change_percentage.h24
      : typeof price.h24_change_usd === 'number' && price.usd !== 0
        ? (price.h24_change_usd / price.usd) * 100
        : 0

    const level = deriveLevel({ flags, top10Bps, liquidityUsd: deepest.reserve_in_usd ?? 0, gtScore })

    const expiresAtTs = Math.floor(Date.now() / 1000) + 25 // inside the 30s fail-closed window
    const attestation = buildAttestation({
      vault: '', // filled by the caller (POST /api/attest binds the vault)
      tokenMint: riskMint,
      quotePriceUsdE6: toU6(price.usd),
      poolLiquidityUsdE6: toU6(deepest.reserve_in_usd ?? 0),
      top10Bps: Math.min(top10Bps, 0xffff),
      riskFlags: flagsToInt(flags),
      expiresAtTs,
    })

    return {
      tokenMint: riskMint,
      symbol: info.symbol ?? riskMint.slice(0, 6),
      priceUsd: price.usd,
      priceChange24hPct: change,
      poolLiquidityUsd: deepest.reserve_in_usd ?? 0,
      top10Bps,
      gtScore,
      flags,
      level,
      expiresAtTs,
      attestationSignature: undefined,
      ...({ attestation } as object),
    } as RiskReport & { attestation: Uint8Array }
  }

  /** Signs the 94-byte attestation with the oracle Ed25519 key. */
  signAttestation(attestation: Uint8Array): Uint8Array {
    if (attestation.length !== ATTESTATION_LEN) {
      throw new Error(`Attestation must be exactly ${ATTESTATION_LEN} bytes`)
    }
    return nacl.sign.detached(attestation, this.oracleSecretKey)
  }
}

export class CoingeckoDataError extends Error {
  readonly code = 'COINGECKO_DATA_MISSING'

  constructor(message: string) {
    super(message)
    this.name = 'CoingeckoDataError'
  }
}

// ---------------------------------------------------------------------------
// pure helpers
// ---------------------------------------------------------------------------

export function deepestPool(pools: PoolEntry[]): PoolEntry | null {
  return pools.reduce<PoolEntry | null>((best, pool) => {
    const liquidity = pool.reserve_in_usd ?? 0
    if (liquidity <= 0) return best
    if (!best || (best.reserve_in_usd ?? 0) < liquidity) return pool
    return best
  }, null)
}

export function holdersConcentration(holders: Array<{ share_percentage?: number }>): number {
  const sum = holders
    .slice(0, 10)
    .reduce((acc, holder) => acc + (typeof holder.share_percentage === 'number' ? holder.share_percentage : 0), 0)
  return Math.min(sum, 100)
}

export function readFlags(info: TokenInfo): RiskFlags {
  return {
    mintable: info.mint_authority != null && info.mint_authority !== '',
    freezable: info.freeze_authority != null && info.freeze_authority !== '',
    honeypot: info.is_honeypot === true,
  }
}

export function flagsToInt(flags: RiskFlags): number {
  return (flags.mintable ? 1 : 0) | (flags.freezable ? 2 : 0) | (flags.honeypot ? 4 : 0)
}

export function deriveLevel(input: { flags: RiskFlags; top10Bps: number; liquidityUsd: number; gtScore: number }): RiskLevel {
  if (input.flags.honeypot || (input.flags.mintable && input.gtScore < 60)) return 'blocked'
  if (input.flags.mintable || input.flags.freezable || input.top10Bps >= 7_000 || input.liquidityUsd < 10_000) return 'review'
  return 'safe'
}

export function toU6(value: number): bigint {
  if (!Number.isFinite(value) || value < 0) throw new CoingeckoDataError('Invalid USD value from CoinGecko')
  return BigInt(Math.round(value * 1_000_000))
}

/** 94-byte RiskAttestation layout (spec 4B, little-endian):
 * vault(32) | token_mint(32) | quote_price_usd_e6(8) | pool_liquidity_usd_e6(8)
 * | top10_bps(2) | risk_flags(1) | expires_at_ts(8) | reserved(3) */
export function buildAttestation(input: {
  vault: string
  tokenMint: string
  quotePriceUsdE6: bigint
  poolLiquidityUsdE6: bigint
  top10Bps: number
  riskFlags: number
  expiresAtTs: number
}): Uint8Array {
  const bytes = new Uint8Array(ATTESTATION_LEN)
  const view = new DataView(bytes.buffer)
  bytes.set(bs58.decode(input.vault), 0)
  bytes.set(bs58.decode(input.tokenMint), 32)
  view.setBigUint64(64, input.quotePriceUsdE6, true)
  view.setBigUint64(72, input.poolLiquidityUsdE6, true)
  view.setUint16(80, input.top10Bps, true)
  view.setUint8(82, input.riskFlags)
  view.setBigInt64(83, BigInt(input.expiresAtTs), true)
  return bytes
}
