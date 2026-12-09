import { address, type Rpc, type SolanaRpcApi } from '../../../node_modules/@solana/kit/dist/types'
import { useQuery } from '@tanstack/react-query'
import { useWallet } from '../wallet/use-wallet'

/** Live mint decimals via real RPC getTokenSupply — needed to render raw
 * amounts as human-readable token amounts (never raw units in UI, spec §5A). */
export function useMintDecimals(mint: string | null | undefined) {
  const { client } = useWallet()
  return useQuery({
    enabled: mint != null && mint.length > 0,
    queryKey: ['mint-decimals', mint],
    staleTime: 10 * 60_000, // mint decimals are immutable
    queryFn: async (): Promise<number> => {
      if (!mint) throw new Error('Mint not provided')
      const supply = await (client.rpc as Rpc<SolanaRpcApi>).getTokenSupply(address(mint)).send()
      return supply.value.decimals
    },
  })
}
