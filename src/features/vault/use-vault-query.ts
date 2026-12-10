import {
  address as toAddress,
  type Address,
  type Rpc,
  type SolanaRpcApi,
} from '@solana/kit'
import { useQuery } from '@tanstack/react-query'
import { fetchAegisVault } from '@project/anchor'
import { useWallet } from '../wallet/use-wallet'
import { findVaultPda, getQuoteMint, VaultProgramNotConfiguredError } from './vault-addresses'

export interface VaultSnapshot {
  /** Vault PDA address (real, derived offline from the configured program). */
  address: Address
  /** Whether the vault account exists onchain for the connected owner. */
  exists: boolean
  /** Native lamports held directly by the vault PDA. */
  lamports: bigint
  /** Vault-owned quote SPL token balance in raw units (null when no ATA). */
  quoteRaw: bigint | null
  /** Quote mint when configured via env (null = native SOL). */
  quoteMint: Address | null
  /** Quote mint decimals (cached onchain). */
  quoteDecimals: number
  /** Immutable hourly hard cap (raw quote units) set at initialization. */
  hardCapQuotePerHour: bigint
  /** Quote raw units already spent in the current rolling hard-cap window. */
  spentInWindowQuote: bigint
  /** Unix seconds when the current hard-cap window started. */
  windowStartTs: number
  /** Policy: max USD per hour the agent may deploy autonomously (u6 fixed). */
  maxAutonomousUsdPerHourE6: bigint
  /** Policy: minimum pool liquidity USD (u6 fixed) for autonomous swaps. */
  minPoolLiquidityUsdE6: bigint
  /** Policy: max top-10 holder concentration in basis points. */
  maxTop10HolderBps: number
  /** Policy: block tokens with an active mint authority. */
  blockMintable: boolean
  /** Policy: block tokens with an active freeze authority. */
  blockFreezable: boolean
  /** Monotonic swap nonce — advances on every settled guarded swap. */
  nonce: number
  /** True between begin/finalize of a guarded swap (same-tx only). */
  pendingSwapActive: boolean
}

/**
 * Real vault snapshot via RPC. The PDA is derived offline (real computation);
 * account existence, lamports and the vault-owned quote ATA come from live
 * cluster reads, and the FULL AegisVault state (policy + hard-cap fields) is
 * decoded with the Codama-generated client. Errors are real: no program id
 * configured throws VaultProgramNotConfiguredError and the UI renders the
 * decoded error.
 */
export function useVaultQuery() {
  const { address: owner, client } = useWallet()

  return useQuery({
    enabled: owner != null,
    queryKey: ['vault', owner],
    staleTime: 10_000,
    retry: (failureCount, error) => {
      // Configuration errors are not transient — surface immediately.
      if (error instanceof VaultProgramNotConfiguredError) return false
      return failureCount < 2
    },
    queryFn: async (): Promise<VaultSnapshot> => {
      if (!owner) throw new Error('Wallet not connected')
      const ownerAddress = toAddress(owner)
      const [vaultAddress] = await findVaultPda(ownerAddress)
      const quoteMint = getQuoteMint()

      const accountInfo = await (client.rpc as Rpc<SolanaRpcApi>)
        .getAccountInfo(vaultAddress, {
          encoding: 'base64',
          commitment: 'confirmed',
        })
        .send()

      if (accountInfo.value == null) {
        return {
          address: vaultAddress,
          exists: false,
          lamports: 0n,
          quoteRaw: null,
          quoteMint,
          quoteDecimals: 6,
          hardCapQuotePerHour: 0n,
          spentInWindowQuote: 0n,
          windowStartTs: 0,
          maxAutonomousUsdPerHourE6: 0n,
          minPoolLiquidityUsdE6: 0n,
          maxTop10HolderBps: 0,
          blockMintable: true,
          blockFreezable: true,
          nonce: 0,
          pendingSwapActive: false,
        }
      }

      // Full state decode via the generated Codama client — real account
      // data, real fields (policy, hard-cap window, nonce).
      const vault = await fetchAegisVault(rpcFromClient(client), vaultAddress)

      let quoteRaw: bigint | null = null
      if (vault.data.quoteMint != null) {
        const tokenAccounts = await (client.rpc as Rpc<SolanaRpcApi>)
          .getTokenAccountsByOwner(vaultAddress, { mint: vault.data.quoteMint }, { encoding: 'jsonParsed' })
          .send()
        for (const account of tokenAccounts.value) {
          const parsed = account.account.data.parsed
          if (parsed && typeof parsed === 'object' && 'info' in parsed) {
            const info = (parsed as { info?: { tokenAmount?: { amount?: string } } }).info
            const amount = info?.tokenAmount?.amount
            if (amount) quoteRaw = (quoteRaw ?? 0n) + BigInt(amount)
          }
        }
      }

      return {
        address: vaultAddress,
        exists: true,
        lamports: BigInt(accountInfo.value.lamports),
        quoteRaw,
        quoteMint,
        quoteDecimals: vault.data.quoteDecimals,
        hardCapQuotePerHour: vault.data.hardCapQuotePerHour,
        spentInWindowQuote: vault.data.spentInWindowQuote,
        windowStartTs: Number(vault.data.windowStartTs),
        maxAutonomousUsdPerHourE6: vault.data.maxAutonomousUsdPerHourE6,
        minPoolLiquidityUsdE6: vault.data.minPoolLiquidityUsdE6,
        maxTop10HolderBps: vault.data.maxTop10HolderBps,
        blockMintable: vault.data.blockMintable,
        blockFreezable: vault.data.blockFreezable,
        nonce: Number(vault.data.nonce),
        pendingSwapActive: vault.data.pendingSwapActive,
      }
    },
  })
}

/** The wallet-ui kit client carries a standard kit rpc — reuse it for fetches. */
function rpcFromClient(client: { rpc: unknown }): Parameters<typeof fetchAegisVault>[0] {
  return client.rpc as Parameters<typeof fetchAegisVault>[0]
}

/** Re-export so screens can branch on the real configuration error class. */
export { VaultProgramNotConfiguredError }
