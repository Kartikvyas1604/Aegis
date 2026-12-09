import {
  address as toAddress,
  type Address,
  type Rpc,
  type SolanaRpcApi,
} from '../../../node_modules/@solana/kit/dist/types'
import { useQuery } from '@tanstack/react-query'
import { useWallet } from '../wallet/use-wallet'
import { findVaultPda, getQuoteMint, VaultProgramNotConfiguredError } from './vault-addresses'

export interface VaultSnapshot {
  /** Vault PDA address (real, derived offline from the configured program). */
  address: Address
  /** Whether the vault account exists onchain for the connected owner. */
  exists: boolean
  /** Native lamports held directly by the vault PDA. */
  lamports: bigint
  /** Vault-owned quote SPL token balance in raw units (null when quote is SOL or no ATA). */
  quoteRaw: bigint | null
  /** Quote mint when configured via env (null = native SOL). */
  quoteMint: Address | null
}

/**
 * Real vault snapshot via RPC. The PDA is derived offline (real computation);
 * account existence, lamports and the vault-owned quote ATA come from live
 * cluster reads. Errors are real: no program id configured throws
 * VaultProgramNotConfiguredError and the UI renders the decoded error.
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
        return { address: vaultAddress, exists: false, lamports: 0n, quoteRaw: null, quoteMint }
      }

      let quoteRaw: bigint | null = null
      if (quoteMint) {
        const tokenAccounts = await (client.rpc as Rpc<SolanaRpcApi>)
          .getTokenAccountsByOwner(vaultAddress, { mint: quoteMint }, { encoding: 'jsonParsed' })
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
      }
    },
  })
}

/** Re-export so screens can branch on the real configuration error class. */
export { VaultProgramNotConfiguredError }
