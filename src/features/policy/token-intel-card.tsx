import { Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { OhlcvSparkline } from '../../components/ohlcv-sparkline'
import { RiskBadge } from '../../components/risk-badge'
import { Badge } from '../../components/ui/badge'
import { Attribution } from '../../components/ui/attribution'
import { ErrorState } from '../../components/ui/states'
import { FormattedNumber } from '../../components/ui/formatted-number'
import { Skeleton } from '../../components/ui/skeleton'
import type { OhlcvPoint, RiskReport } from '../../api/types'
import { cn } from '../../utils/cn'

export interface TokenIntelCardProps {
  mint: string
  report: RiskReport | null
  /** Real CoinGecko OHLCV closes (fetched separately from the report). */
  ohlcv: OhlcvPoint[]
  isLoading: boolean
  error: unknown
  onRetry: () => void
  onOpenPolicy?: () => void
  className?: string
}

/**
 * CoinGecko Token Intelligence (spec §5B2): live price + 24h change, real
 * OHLCV sparkline, pool liquidity, top-10 concentration, GT score and
 * authority pills. The signed percent pairs color with a +/- sign so it
 * works for color-blind users; nothing renders until real data arrives.
 */
export function TokenIntelCard({
  mint,
  report,
  ohlcv,
  isLoading,
  error,
  onRetry,
  onOpenPolicy,
  className,
}: TokenIntelCardProps) {
  if (error && report === null) {
    return <ErrorState error={error} onRetry={onRetry} onOpenPolicy={onOpenPolicy} className={className} />
  }

  return (
    <View className={cn('rounded-xl border border-border bg-card p-4', className)}>
      {report === null ? (
        <>
          {/* Shaped loading: price row, sparkline, stats grid */}
          <View className="flex-row items-baseline justify-between">
            <Skeleton className="h-7 w-32" accessibilityLabel="Loading price" />
            <Skeleton className="h-4 w-16" />
          </View>
          <Skeleton className="mt-3 h-12 w-full" accessibilityLabel="Loading sparkline" />
          <View className="mt-3 flex-row gap-2">
            <Skeleton className="h-14 flex-1" />
            <Skeleton className="h-14 flex-1" />
          </View>
        </>
      ) : (
        <>
          <View className="flex-row items-baseline justify-between">
            {/* 24h change pairs color with the explicit +/− sign from the formatter */}
            <FormattedNumber value={report.priceUsd} type="token_price" context="detailed" className="text-2xl" />
            <FormattedNumber
              value={report.priceChange24hPct}
              type="percent"
              context="compact"
              sign="always"
              className={cn('text-sm', report.priceChange24hPct >= 0 ? 'text-success' : 'text-danger')}
            />
          </View>
          <Text
            className="font-mono text-xs text-muted-foreground"
            numberOfLines={1}
            accessibilityLabel={`Mint ${mint}`}
          >
            {mint.length > 24 ? `${mint.slice(0, 12)}…${mint.slice(-8)}` : mint}
          </Text>

          <View className="mt-3">
            <OhlcvSparkline data={ohlcv} width={320} height={48} />
          </View>

          <View className="mt-3 flex-row gap-2">
            <View className="flex-1 rounded-lg border border-border bg-muted p-2.5">
              <Text className="text-xs uppercase tracking-widest text-muted-foreground">Pool liquidity</Text>
              <FormattedNumber
                value={report.poolLiquidityUsd}
                type="fiat_value"
                context="compact"
                className="mt-0.5 text-base"
              />
            </View>
            <View className="flex-1 rounded-lg border border-border bg-muted p-2.5">
              <Text className="text-xs uppercase tracking-widest text-muted-foreground">Top-10 holders</Text>
              <FormattedNumber
                value={report.top10Bps / 100}
                type="percent"
                context="compact"
                className={cn('mt-0.5 text-base', report.top10Bps > 4_000 ? 'text-danger' : 'text-foreground')}
              />
            </View>
          </View>

          <View className="mt-3 flex-row flex-wrap gap-1.5">
            <RiskBadge kind="level" level={report.level} />
            <RiskBadge kind="mint" active={report.flags.mintable} />
            <RiskBadge kind="freeze" active={report.flags.freezable} />
            {report.flags.honeypot ? <RiskBadge kind="honeypot" active /> : null}
            <Badge
              severity={report.gtScore >= 80 ? 'safe' : report.gtScore >= 50 ? 'warning' : 'blocked'}
              label={`GT ${report.gtScore}`}
            />
          </View>

          <Attribution className="mt-2" />
        </>
      )}
    </View>
  )
}
