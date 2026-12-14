import {
  createSolanaRpc,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Rpc,
  type GetAccountInfoApi,
  type GetEpochInfoApi,
  type GetSlotApi,
} from '@solana/kit'
import type { CoingeckoClient } from './coingecko'
import type { RiskEngine } from './riskEngine'

/**
 * Read-only Solana RPC access for the proxy: live vault state, token
 * balances and the widget summary. All reads are real RPC calls — no caching
 * shortcuts that could serve stale money values.
 */

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const CLOCK_SYSVAR = 'SysvarC1ock11111111111111111111111111111111'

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
  /** Live CoinGecko wallet PnL for the vault owner (null when unavailable). */
  ownerPnl: {
    pnlUsd: number | null
    totalUsd: number | null
    realizedUsd: number | null
    unrealizedUsd: number | null
  } | null
  updatedAt: string
}

interface VaultRawFields {
  owner: string
  quoteMint: string
  quoteDecimals: number
  hardCapQuotePerHour: bigint
  windowStartTs: number
  spentInWindowQuote: bigint
  pendingSwapActive: boolean
  nonce: number
}

export class SolanaReader {
  private readonly rpc: Rpc<GetAccountInfoApi & GetSlotApi & GetEpochInfoApi>

  constructor(rpcUrl: string) {
    this.rpc = createSolanaRpc(rpcUrl)
  }

  async getSlot(): Promise<number> {
    const slot = await this.rpc.getSlot({ commitment: 'confirmed' }).send()
    return Number(slot)
  }

  private async rawAccount(address: string): Promise<Buffer | null> {
    const info = await this.rpc.getAccountInfo(address as never, { encoding: 'base64', commitment: 'confirmed' }).send()
    if (!info.value) return null
    return Buffer.from(info.value.data[0], 'base64')
  }

  async tokenBalance(ata: string): Promise<{ amount: bigint; mint: string; owner: string } | null> {
    const data = await this.rawAccount(ata)
    if (!data || data.length < 72) return null
    return {
      amount: data.readBigUInt64LE(64),
      mint: decodeBase58(data.subarray(0, 32)),
      owner: decodeBase58(data.subarray(32, 64)),
    }
  }

  async vaultState(vault: string): Promise<VaultRawFields | null> {
    const data = await this.rawAccount(vault)
    if (!data) return null
    let offset = 8 // account discriminator
    const read = (n: number): Buffer => {
      const out = Buffer.from(data.subarray(offset, offset + n))
      offset += n
      return out
    }
    const owner = decodeBase58(read(32))
    const quoteMint = decodeBase58(read(32))
    const quoteDecimals = read(1)[0]
    offset += 33 // hardware_pubkey
    offset += 32 // attestation_oracle
    const hardCapQuotePerHour = read(8).readBigUInt64LE(0)
    offset += 8 // max_autonomous_usd_per_hour_e6
    offset += 8 // min_pool_liquidity_usd_e6
    offset += 2 // max_top10_holder_bps
    offset += 1 // block_mintable
    offset += 1 // block_freezable
    const windowStartTs = Number(read(8).readBigInt64LE(0))
    const spentInWindowQuote = read(8).readBigUInt64LE(0)
    const pendingSwapActive = read(1)[0] !== 0
    offset += 1 // pending_mode
    offset += 8 // pending_nonce
    offset += 32 // pending_dest_mint
    offset += 8 // pending_min_out
    offset += 8 // pending_dest_pre_balance
    offset += 32 // pending_executor_quote_ata
    offset += 8 // pending_amount_in
    offset += 8 // pending_expires_at_ts
    const nonce = Number(read(8).readBigUInt64LE(0))
    if (quoteDecimals === undefined) throw new Error('Vault account truncated')
    return {
      owner,
      quoteMint,
      quoteDecimals,
      hardCapQuotePerHour,
      windowStartTs,
      spentInWindowQuote,
      pendingSwapActive,
      nonce,
    }
  }

  async clockUnixTimestamp(): Promise<number> {
    const data = await this.rawAccount(CLOCK_SYSVAR)
    if (!data) throw new Error('Clock sysvar unavailable')
    return Number(data.readBigInt64LE(32))
  }

  /** Live vault summary for the app home screen + Android widget. */
  async readVaultSummary(vault: string, cg: CoingeckoClient, riskEngine: RiskEngine): Promise<VaultSummary> {
    const state = await this.vaultState(vault)
    if (!state) throw new Error(`Vault ${vault} not found — initialize it first.`)
    const quoteAta = await findAtaAddress(vault, state.quoteMint)
    const quoteBalance = await this.tokenBalance(quoteAta)
    const riskMint = riskEngine.resolveRiskMint(state.quoteMint)
    const prices = await cg.tokenPrices([riskMint])
    const price = prices[riskMint]?.usd ?? 0
    const decimals = 10n ** BigInt(state.quoteDecimals)
    const balance = quoteBalance?.amount ?? 0n
    const vaultUsd = balance > 0n ? (Number(balance) / Number(decimals)) * price : 0
    const now = await this.clockUnixTimestamp()
    const windowRemainingSeconds = Math.max(0, 3_600 - Math.max(0, now - state.windowStartTs))
    // Live CoinGecko wallet PnL for the vault owner — optional enrichment:
    // a PnL endpoint failure must never fail the summary, absence is honest.
    const ownerPnl = await cg
      .walletPnl(state.owner)
      .then((pnl) => ({
        pnlUsd: pnl.pnl_usd ?? null,
        totalUsd: pnl.total_usd ?? null,
        realizedUsd: pnl.realized_usd ?? null,
        unrealizedUsd: pnl.unrealized_usd ?? null,
      }))
      .catch(() => null)
    return {
      vault,
      owner: state.owner,
      quoteBalanceRaw: String(balance),
      quoteDecimals: state.quoteDecimals,
      quotePriceUsd: price,
      vaultUsd: Number.isFinite(vaultUsd) ? vaultUsd : 0,
      hardCapPerHourRaw: String(state.hardCapQuotePerHour),
      spentInWindowRaw: String(state.spentInWindowQuote),
      windowRemainingSeconds,
      nonce: state.nonce,
      pendingSwapActive: state.pendingSwapActive,
      blockedCount: 0, // filled by routes from the audit table
      ownerPnl,
      updatedAt: new Date().toISOString(),
    }
  }
}

async function findAtaAddress(owner: string, mint: string): Promise<string> {
  const [ata] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM as never,
    seeds: [
      getAddressEncoder().encode(owner as never),
      getAddressEncoder().encode(TOKEN_PROGRAM as never),
      getAddressEncoder().encode(mint as never),
    ],
  })
  return ata
}

function decodeBase58(bytes: Buffer): string {
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += (digits[i] ?? 0) << 8
      const digit = carry % 58
      digits[i] = digit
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
  for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i] ?? 0]
  return out
}
