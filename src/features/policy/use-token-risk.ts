import { useQuery } from '@tanstack/react-query'
import { proxyClient } from '../../api/proxyClient'
import type { OhlcvPoint, RiskReport } from '../../api/types'

export interface TokenRiskResult {
  mint: string | null
  report: RiskReport | null
  ohlcv: OhlcvPoint[]
  isLoading: boolean
  error: unknown
  refetch: () => void
}

/** Solana base58 pubkey validation for scanned addresses. */
export function isValidMint(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim())
}

/**
 * Live CoinGecko risk report + OHLCV candles via aegis-proxy. Two parallel
 * real queries; any failure surfaces as an honest error state (no synthetic
 * risk data, ever).
 */
export function useTokenRisk(mint: string | null): TokenRiskResult {
  const reportQuery = useQuery({
    enabled: mint != null,
    queryKey: ['token-risk', mint],
    retry: false,
    staleTime: 10_000,
    queryFn: async (): Promise<RiskReport> => {
      if (!mint) throw new Error('No mint scanned')
      return proxyClient.tokenRisk(mint)
    },
  })
  const ohlcvQuery = useQuery({
    enabled: mint != null,
    queryKey: ['token-ohlcv', mint],
    retry: false,
    staleTime: 30_000,
    queryFn: async (): Promise<OhlcvPoint[]> => {
      if (!mint) throw new Error('No mint scanned')
      return proxyClient.ohlcv(mint, 24)
    },
  })

  return {
    mint,
    report: reportQuery.data ?? null,
    ohlcv: ohlcvQuery.data ?? [],
    isLoading: reportQuery.isPending || ohlcvQuery.isPending,
    error: reportQuery.error ?? ohlcvQuery.error,
    refetch: () => {
      void reportQuery.refetch()
      void ohlcvQuery.refetch()
    },
  }
}
