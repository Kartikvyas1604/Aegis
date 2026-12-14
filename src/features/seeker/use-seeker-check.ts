import { address, createSolanaRpc, type Rpc, type SolanaRpcApi } from '@solana/kit'
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token'
import { useQuery } from '@tanstack/react-query'
import { useWallet } from '../wallet/use-wallet'
import type { SeekerCheckResult } from './seeker-config'

const MAINNET_RPC = 'https://api.mainnet-beta.solana.com'

/**
 * Real Seeker Genesis Token check using Solana Mobile's maintained
 * @solana-mobile/skr-genesis-token package — a mint is an SGT only when both
 * its TokenGroupMember group AND its MetadataPointer equal the SGT group
 * mint (GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te), decoded from the mint
 * bytes. There is no single SGT mint: every Seeker device mints its own, so
 * the per-device mints are what identify real holders. SGTs exist only on
 * mainnet, so this check always reads mainnet — whatever cluster the vault
 * lives on.
 */
export function useSeekerCheck() {
  const { account } = useWallet()

  return useQuery({
    enabled: !!account,
    queryKey: ['seeker-sgt', account?.address],
    staleTime: 60_000,
    queryFn: async (): Promise<SeekerCheckResult> => {
      if (!account) return { configured: true, verified: false, balance: 0 }
      const rpc = createSolanaRpc(MAINNET_RPC) as unknown as Rpc<SolanaRpcApi>
      const tokens = await getSeekerGenesisTokens(rpc, account.address)
      return { configured: true, verified: tokens.length > 0, balance: tokens.length }
    },
  })
}
