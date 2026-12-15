import { ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react-native'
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
import { cssColorToRgba } from '../../utils/css-color'

export interface ActivePolicyRules {
  minPoolLiquidityUsd: number
  maxTop10HolderPct: number
  blockMintable: boolean
  blockFreezable: boolean
}

export interface TokenIntelCardProps {
  mint: string
  report: RiskReport | null
  /** Real CoinGecko OHLCV closes (fetched separately from the report). */
  ohlcv: OhlcvPoint[]
  isLoading: boolean
  error: unknown
  onRetry: () => void
  onOpenPolicy?: () => void
  /** Vault's active policy rules for the Pre-trade Firewall Decision banner. */
  policy?: ActivePolicyRules
  className?: string
}

function formatCompactUsd(usd: number): string {
  if (usd >= 1_000_000) return `${(usd / 1_000_000).toFixed(1)}M`
  if (usd >= 1_000) return `${(usd / 1_000).toFixed(usd % 1_000 === 0 ? 0 : 1)}K`
  return `${Math.round(usd)}`
}

/**
 * CoinGecko Token Intelligence + Pre-trade Firewall Verdict: evaluates the live
 * CoinGecko security metrics directly against the user's active vault policy.
 */
export function TokenIntelCard({
  mint,
  report,
  ohlcv,
  error,
  onRetry,
  onOpenPolicy,
  policy,
  className,
}: TokenIntelCardProps) {
  const dangerColor = cssColorToRgba(String(useCSSVariable('--color-danger') ?? '#f87171'))
  const warningColor = cssColorToRgba(String(useCSSVariable('--color-warning') ?? '#fbbf24'))
  const successColor = cssColorToRgba(String(useCSSVariable('--color-success') ?? '#4ade80'))

  if (error && report === null) {
    return <ErrorState error={error} onRetry={onRetry} onOpenPolicy={onOpenPolicy} className={className} />
  }

  const trippedReasons: string[] = []
  if (report && policy) {
    if (report.flags.honeypot) trippedReasons.push('Honeypot detected')
    if (policy.blockMintable && report.flags.mintable) trippedReasons.push('Mint authority active')
    if (policy.blockFreezable && report.flags.freezable) trippedReasons.push('Freeze authority active')
    const top10Pct = report.top10Bps / 100
    if (top10Pct > policy.maxTop10HolderPct) {
      trippedReasons.push(`Top-10 holders ${top10Pct.toFixed(2)}% > ${policy.maxTop10HolderPct}% max`)
    }
    if (report.poolLiquidityUsd < policy.minPoolLiquidityUsd) {
      trippedReasons.push(
        `Liquidity $${formatCompactUsd(report.poolLiquidityUsd)} < $${formatCompactUsd(policy.minPoolLiquidityUsd)} min`,
      )
    }
  }

  const verdictKind =
    trippedReasons.length > 0 || report?.level === 'blocked'
      ? 'blocked'
      : report?.level === 'review'
        ? 'review'
        : 'safe'

  return (
    <View className={cn('rounded-xl border border-border bg-card p-4', className)}>
      {report === null ? (
        <>
          <View className="flex-row items-baseline justify-between">
            <Skeleton className="h-7 w-32" accessibilityLabel="Loading price" />
            <Skeleton className="h-4 w-16" />
          </View>
          <Skeleton className="mt-3 h-14 w-full" accessibilityLabel="Loading sparkline" />
          <View className="mt-3 flex-row gap-2">
            <Skeleton className="h-14 flex-1" />
            <Skeleton className="h-14 flex-1" />
          </View>
        </>
      ) : (
        <>
          {/* Pre-trade Firewall Decision Banner */}
          <View
            className={cn(
              'mb-3 rounded-xl border p-3',
              verdictKind === 'blocked' && 'border-danger/35 bg-danger/10',
              verdictKind === 'review' && 'border-warning/35 bg-warning/10',
              verdictKind === 'safe' && 'border-success/35 bg-success/10',
            )}
          >
            <View className="flex-row items-center gap-2">
              {verdictKind === 'blocked' ? (
                <ShieldAlert size={15} color={dangerColor} aria-hidden />
              ) : verdictKind === 'review' ? (
                <TriangleAlert size={15} color={warningColor} aria-hidden />
              ) : (
                <ShieldCheck size={15} color={successColor} aria-hidden />
              )}
              <Text
                className={cn(
                  'flex-1 text-xs font-semibold uppercase tracking-wider',
                  verdictKind === 'blocked' && 'text-danger',
                  verdictKind === 'review' && 'text-warning',
                  verdictKind === 'safe' && 'text-success',
                )}
              >
                {trippedReasons.length > 0
                  ? 'Blocked by your policy'
                  : verdictKind === 'blocked'
                    ? 'Blocked by CoinGecko risk'
                    : verdictKind === 'review'
                      ? 'Caution — review flags'
                      : 'Passes your policy'}
              </Text>
            </View>
            <Text className="mt-1 text-xs font-body text-foreground">
              {trippedReasons.length > 0
                ? trippedReasons.join(' · ')
                : verdictKind === 'safe'
                  ? 'All active vault rules satisfied for autonomous execution.'
                  : 'Elevated risk signal — check liquidity and concentration before trading.'}
            </Text>
          </View>

          <View className="flex-row items-baseline justify-between">
            <View className="flex-row items-baseline gap-2">
              <FormattedNumber value={report.priceUsd} type="token_price" context="detailed" className="text-2xl" />
              <Text className="font-mono text-xs uppercase text-muted-foreground">{report.symbol}</Text>
            </View>
            <FormattedNumber
              value={report.priceChange24hPct}
              type="percent"
              context="compact"
              sign="always"
              className={cn(
                'text-sm',
                report.priceChange24hPct > 0
                  ? 'text-success'
                  : report.priceChange24hPct < 0
                    ? 'text-danger'
                    : 'text-muted-foreground',
              )}
            />
          </View>
          <Text
            className="mt-0.5 font-mono text-xs text-muted-foreground"
            numberOfLines={1}
            accessibilityLabel={`Mint ${mint}`}
          >
            {mint.length > 24 ? `${mint.slice(0, 12)}…${mint.slice(-8)}` : mint}
          </Text>

          <View className="mt-3">
            <OhlcvSparkline data={ohlcv} height={56} />
          </View>

          <View className="mt-3 flex-row gap-2">
            <View className="flex-1 rounded-lg border border-border bg-muted p-2.5">
              <Text className="text-[11px] font-medium text-muted-foreground">Pool liquidity</Text>
              <FormattedNumber
                value={report.poolLiquidityUsd}
                type="fiat_value"
                context="compact"
                className="mt-0.5 text-base"
              />
            </View>
            <View className="flex-1 rounded-lg border border-border bg-muted p-2.5">
              <Text className="text-[11px] font-medium text-muted-foreground">Top-10 holders</Text>
              <FormattedNumber
                value={report.top10Bps / 100}
                type="percent"
                context="compact"
                className={cn(
                  'mt-0.5 text-base',
                  policy && report.top10Bps / 100 > policy.maxTop10HolderPct ? 'text-danger' : 'text-foreground',
                )}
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
              label={`GT ${Number.isFinite(report.gtScore) ? report.gtScore.toFixed(1) : '0.0'}`}
            />
          </View>

          <Attribution className="mt-2" />
        </>
      )}
    </View>
  )
}
