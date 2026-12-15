import { useQuery } from '@tanstack/react-query'
import { proxyClient } from '../../api/proxyClient'

/**
 * Live quote price (USD) from CoinGecko via aegis-proxy. Refetches every 30s
 * while enabled so the hero USD value tracks the market. Fails honestly —
 * when the proxy is down there is no USD row, never a made-up number.
 */
export function useQuotePriceUsd(mint: string | null, enabled: boolean) {
  return useQuery({
    enabled: enabled && mint != null,
    queryKey: ['quote-price', mint],
    refetchInterval: 30_000,
    retry: false,
    staleTime: 10_000,
    queryFn: async (): Promise<number> => {
      if (!mint) throw new Error('Quote mint not configured')
      const report = await proxyClient.tokenRisk(mint)
      if (!Number.isFinite(report.priceUsd) || report.priceUsd <= 0) {
        throw new Error('Quote price unavailable')
      }
      return report.priceUsd
    },
  })
}
