import { useQuery } from '@tanstack/react-query'
import { proxyClient } from '../../api/proxyClient'
import type { VaultSummary } from '../../api/types'

/**
 * Live vault summary from aegis-proxy (`/api/vault-summary?vault=`),
 * including CoinGecko `ownerPnl` and persisted `blockedCount`.
 */
export function useVaultSummary(vaultPubkey: string | null) {
  return useQuery({
    enabled: vaultPubkey != null,
    queryKey: ['vault-summary', vaultPubkey],
    refetchInterval: 30_000,
    staleTime: 10_000,
    retry: 1,
    queryFn: async (): Promise<VaultSummary> => {
      if (!vaultPubkey) throw new Error('Vault not initialized')
      return proxyClient.vaultSummary(vaultPubkey)
    },
  })
}
