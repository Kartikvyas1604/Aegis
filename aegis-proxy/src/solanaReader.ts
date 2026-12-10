import { getBase64EncodedWireTransaction } from '@solana/kit'
import type { CoingeckoClient } from './coingecko'
import type { RiskEngine } from './riskEngine'

/**
 * Read-only Solana RPC access for the proxy: live vault state, token
 * balances, pool liquidity and the widget summary. All reads are real RPC
 * calls — no caching shortcuts that could serve stale money values.
 */

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const AMM_PROGRAM = 'DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe'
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
  updatedAt: string
}

export class SolanaReader {
  private readonly rpc: { [key: string]: (...args: never[]) => { send: () => Promise<unknown> } }

  constructor(rpcUrl: string) {
    // Created through kit's factory to inherit correct transports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createSolanaRpc } = require('@solana/kit') as typeof import('@solana/kit')
    this.rpc = createSolanaRpc(rpcUrl) as unknown as { [key: string]: (...args: never[]) => { send: () => Promise<unknown> } }
  }

  async getSlot(): Promise<number> {
    const { context } = await (this.rpc.getSlot({ commitment: 'confirmed' })() as { send: () => Promise<{ context: { slot: number } }> }).send()
    return context.slot
  }

  private async rawAccount(address: string): Promise<Buffer | null> {
    const info = (await (
      this.rpc.getAccountInfo(address as never, { encoding: 'base64', commitment: 'confirmed' }) as unknown as {
        send: () => Promise<{ value: { data: [string, string] } | null }>
      }
    ).send())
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

  async vaultState(vault: string): Promise<{
    owner: string
    quoteMint: string
    quoteDecimals: number
    hardCapQuotePerHour: bigint
    maxAutonomousUsdPerHourE6: bigint
    minPoolLiquidityUsdE6: bigint
    maxTop10HolderBps: number
    windowStartTs: number
    spentInWindowQuote: bigint
    pendingSwapActive: boolean
    nonce: number
  } | null> {
    const data = await this.rawAccount(vault)
    if (!data) return null
    let offset = 8 // discriminator
    const read = (n: number): Buffer => {
      const out = data.subarray(offset, offset + n)
      offset += n
      return Buffer.from(out)
    }
    const owner = decodeBase58(read(32))
    const quoteMint = decodeBase58(read(32))
    const quoteDecimals = read(1)[0]
    const hardwarePubkey = read(33)
    const attestationOracle = decodeBase58(read(32))
    const hardCapQuotePerHour = read(8).readBigUInt64LE(0)
    const maxAutonomousUsdPerHourE6 = read(8).readBigUInt64LE(0)
    const minPoolLiquidityUsdE6 = read(8).readBigUInt64LE(0)
    const maxTop10HolderBps = read(2).readUInt16LE(0)
    const blockMintable = read(1)[0] !== 0
    const blockFreezable = read(1)[0] !== 0
    const windowStartTs = Number(read(8).readBigInt64LE(0))
    const spentInWindowQuote = read(8).readBigUInt64LE(0)
    const pendingSwapActive = read(1)[0] !== 0
    const pendingMode = read(1)[0]
    const pendingNonce = read(8).readBigUInt64LE(0)
    const pendingDestMint = decodeBase58(read(32))
    const pendingMinOut = read(8).readBigUInt64LE(0)
    const pendingDestPreBalance = read(8).readBigUInt64LE(0)
    const pendingExecutorQuoteAta = decodeBase58(read(32))
    const pendingAmountIn = read(8).readBigUInt64LE(0)
    const pendingExpiresAtTs = Number(read(8).readBigInt64LE(0))
    const nonce = Number(read(8).readBigUInt64LE(0))
    void hardwarePubkey
    void attestationOracle
    void blockMintable
    void blockFreezable
    void pendingMode
    void pendingNonce
    void pendingDestMint
    void pendingMinOut
    void pendingDestPreBalance
    void pendingExecutorQuoteAta
    void pendingAmountIn
    void pendingExpiresAtTs
    return {
      owner,
      quoteMint,
      quoteDecimals,
      hardCapQuotePerHour,
      maxAutonomousUsdPerHourE6,
      minPoolLiquidityUsdE6,
      maxTop10HolderBps,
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
    const vaultUsd = (quoteBalance?.amount ?? 0n) > 0
      ? (Number(quoteBalance!.amount) / Number(decimals)) * price
      : 0
    const now = await this.clockUnixTimestamp()
    const windowRemainingSeconds = Math.max(0, 3_600 - Math.max(0, now - state.windowStartTs))
    return {
      vault,
      owner: state.owner,
      quoteBalanceRaw: String(quoteBalance?.amount ?? 0n),
      quoteDecimals: state.quoteDecimals,
      quotePriceUsd: price,
      vaultUsd: Number.isFinite(vaultUsd) ? vaultUsd : 0,
      hardCapPerHourRaw: String(state.hardCapQuotePerHour),
      spentInWindowRaw: String(state.spentInWindowQuote),
      windowRemainingSeconds,
      nonce: state.nonce,
      pendingSwapActive: state.pendingSwapActive,
      blockedCount: 0, // filled by routes from the audit table
      updatedAt: new Date().toISOString(),
    }
  }
}

async function findAtaAddress(owner: string, mint: string): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getProgramDerivedAddress, getAddressEncoder } = require('@solana/kit') as typeof import('@solana/kit')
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

export { getBase64EncodedWireTransaction }

function decodeBase58(bytes: Buffer): string {
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8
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
  for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i]]
  return out
}
