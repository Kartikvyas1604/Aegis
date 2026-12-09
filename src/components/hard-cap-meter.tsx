import { Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { TABULAR_NUMS } from '../theme/tokens'
import { cn } from '../utils/cn'
import { cssColorToRgba } from '../utils/css-color'

export interface HardCapMeterProps {
  /** Consumed amount this hour (token units). Null = not linked yet. */
  value: number | null
  /** The immutable onchain hard cap (token units). */
  max: number | null
  symbol: string
  className?: string
}

/**
 * Hourly hard-cap meter (spec §5B5 widget row): "0.04 / 0.20 SOL". The cap is
 * immutable onchain — even a compromised oracle cannot bypass it. Red when
 * usage crosses 80%.
 */
export function HardCapMeter({ value, max, symbol, className }: HardCapMeterProps) {
  const meterColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? ''))
  const dangerColor = cssColorToRgba(String(useCSSVariable('--color-danger') ?? ''))
  const trackColor = cssColorToRgba(String(useCSSVariable('--color-muted') ?? ''))

  if (value == null || max == null || max <= 0) {
    return (
      <View className={cn('rounded-xl border border-border bg-muted p-3', className)}>
        <Text className="text-xs font-body text-muted-foreground">Hourly hard cap · not linked (GATE 2)</Text>
      </View>
    )
  }

  const ratio = Math.min(1, Math.max(0, value / max))
  const nearCap = ratio >= 0.8

  return (
    <View
      className={cn('rounded-xl border border-border bg-muted p-3', className)}
      accessible
      accessibilityLabel={`Hourly hard cap meter: ${value} of ${max} ${symbol}`}
    >
      <View className="mb-1.5 flex-row items-baseline justify-between">
        <Text className="text-xs uppercase tracking-widest text-muted-foreground">Hard cap · hourly</Text>
        <Text className="font-mono text-xs text-foreground" style={{ fontVariant: [...TABULAR_NUMS] }}>
          {value.toFixed(2)} / {max.toFixed(2)} {symbol}
        </Text>
      </View>
      <View className="h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: trackColor }}>
        <View
          className="h-full rounded-full"
          style={{ width: `${Math.round(ratio * 100)}%`, backgroundColor: nearCap ? dangerColor : meterColor }}
        />
      </View>
      {nearCap ? (
        <Text className="mt-1 text-xs font-body text-danger">
          Over 80% of the cap — next autonomous swap needs your fingerprint.
        </Text>
      ) : null}
    </View>
  )
}
