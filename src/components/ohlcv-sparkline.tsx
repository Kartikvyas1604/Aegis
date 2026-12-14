import { useMemo } from 'react'
import { View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import { useCSSVariable } from 'uniwind'
import type { OhlcvPoint } from '../api/types'
import { cn } from '../utils/cn'
import { cssColorToRgba } from '../utils/css-color'
export interface OhlcvSparklineProps {
  /** Real CoinGecko OHLCV candles — closes are plotted (spec: no fake data). */
  data: OhlcvPoint[]
  width: number
  height: number
  className?: string
  /** Show a dot on the most recent close. */
  showLastDot?: boolean
}

/**
 * Native SVG sparkline over live CoinGecko closes. Green when the window is
 * up, red when down — always paired with a signed delta elsewhere so
 * color-blind users get both signals (never color alone).
 */
export function OhlcvSparkline({ data, width, height, className, showLastDot = true }: OhlcvSparklineProps) {
  const successRaw = useCSSVariable('--color-success')
  const dangerRaw = useCSSVariable('--color-danger')

  const geometry = useMemo(() => {
    // CoinGecko returns newest-first — sort ascending by timestamp or the
    // chart renders right-to-left (the newest close on the LEFT).
    const closes = [...data]
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((point) => point.close)
    if (closes.length < 2) return null
    const min = Math.min(...closes)
    const max = Math.max(...closes)
    const range = max - min
    // Flat window: draw a centered line rather than dividing by zero.
    const scaleY = (value: number) => (range <= 0 ? height / 2 : height - 2 - ((value - min) / range) * (height - 4))
    const stepX = width / (closes.length - 1)
    const points = closes.map((close, i) => `${(i * stepX).toFixed(2)},${scaleY(close).toFixed(2)}`)
    const trendUp = closes[closes.length - 1] >= closes[0]
    return {
      d: `M${points.join(' L')}`,
      trendUp,
      lastX: width - 2.5,
      lastY: scaleY(closes[closes.length - 1]),
      color: cssColorToRgba(String((trendUp ? successRaw : dangerRaw) ?? '')),
    }
  }, [data, width, height, successRaw, dangerRaw])

  if (geometry === null) {
    // Real data only — never fabricate a line while candles load.
    return <View className={cn('rounded-lg bg-muted', className)} style={{ width, height }} />
  }

  return (
    <View
      className={className}
      accessible
      accessibilityLabel={`Price sparkline, trending ${geometry.trendUp ? 'up' : 'down'}`}
    >
      <Svg width={width} height={height}>
        <Path
          d={geometry.d}
          stroke={geometry.color}
          strokeWidth={1.5}
          fill="none"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {showLastDot ? <Circle cx={geometry.lastX} cy={geometry.lastY} r={2.5} fill={geometry.color} /> : null}
      </Svg>
    </View>
  )
}
