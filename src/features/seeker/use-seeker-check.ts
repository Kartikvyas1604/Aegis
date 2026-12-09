import type { Address, Rpc, SolanaRpcApi } from '../../../node_modules/@solana/kit/dist/types'
import { useQuery } from '@tanstack/react-query'
import { useWallet } from '../wallet/use-wallet'
import { getSeekerSgtMint, type SeekerCheckResult } from './seeker-config'

/**
 * Real Seeker Genesis Token check via RPC getTokenAccountsByOwner. Verifies
 * the device badge — never assumed, never faked.
 */
export function useSeekerCheck() {
  const { account, client } = useWallet()

  return useQuery({
    enabled: !!account,
    queryKey: ['seeker-sgt', account?.address],
    staleTime: 60_000,
    queryFn: async (): Promise<SeekerCheckResult> => {
      if (!account) return { configured: false, verified: false, balance: 0 }
      let mint: Address
      try {
        mint = getSeekerSgtMint()
      } catch {
        // Honest unverified state when the build has no SGT mint configured.
        return { configured: false, verified: false, balance: 0 }
      }
      const response = await (client.rpc as Rpc<SolanaRpcApi>)
        .getTokenAccountsByOwner(account.address, { mint }, { encoding: 'jsonParsed' })
        .send()
      let balance = 0
      for (const accountEntry of response.value) {
        const data = accountEntry.account.data
        if ('parsed' in data && data.parsed && typeof data.parsed === 'object' && 'info' in data.parsed) {
          const info = (data.parsed as { info?: { tokenAmount?: { uiAmount?: number } } }).info
          balance += info?.tokenAmount?.uiAmount ?? 0
        }
      }
      return { configured: true, verified: balance > 0, balance }
    },
  })
}
