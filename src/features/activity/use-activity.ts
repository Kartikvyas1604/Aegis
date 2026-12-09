import { useMutation, useQuery } from '@tanstack/react-query'
import { proxyClient } from '../../api/proxyClient'
import type { ActivityEvent } from '../../api/types'

/**
 * Live persisted timeline from aegis-proxy's database (spec §5B4): real
 * events — autonomous swaps, blocked attacks, hardware co-signed overrides —
 * with server-resolved confirmation status. Polls every 15s while the screen
 * lives; failures surface honestly with retry.
 */
export function useActivity(vaultPubkey: string | null) {
  return useQuery({
    enabled: vaultPubkey != null,
    queryKey: ['activity', vaultPubkey],
    refetchInterval: 15_000,
    staleTime: 5_000,
    retry: 1,
    queryFn: async (): Promise<ActivityEvent[]> => {
      if (!vaultPubkey) throw new Error('Vault not initialized')
      return proxyClient.activity(vaultPubkey)
    },
  })
}

/**
 * "Trigger Live Agent Trade" (§5B4) — dispatches a REAL onchain agent run
 * through aegis-proxy so a solo judge can watch the block/rescue loop from
 * one device. The proxy accepting the request is a real HTTP 200; the swap
 * result lands in the feed and on Explorer.
 */
export function useAgentTrade(vaultPubkey: string | null) {
  const runTrade = useMutation({
    mutationKey: ['agent-run', vaultPubkey],
    mutationFn: async (tokenKind: 'safe' | 'risky') => {
      if (!vaultPubkey) throw new Error('Vault not initialized')
      return proxyClient.triggerAgentTrade({ vaultPubkey, tokenKind })
    },
  })
  return { runTrade }
}
