import { useId, useMemo, useState } from 'react'
import { View, type LayoutChangeEvent } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg'
import { useCSSVariable } from 'uniwind'
import type { OhlcvPoint } from '../api/types'
import { cn } from '../utils/cn'
import { cssColorToRgba } from '../utils/css-color'

export interface OhlcvSparklineProps {
  /** Real CoinGecko OHLCV candles — closes are plotted (spec: no fake data). */
  data: OhlcvPoint[]
  /** Optional fixed width; when omitted, measures container width via onLayout. */
  width?: number
  height: number
  className?: string
  /** Show a dot on the most recent close. */
  showLastDot?: boolean
}

/**
 * Responsive native SVG sparkline over live CoinGecko closes with an area
 * gradient fill. Sorted chronologically (oldest left -> newest right);
 * green when up, red when down.
 */
export function OhlcvSparkline({ data, width, height, className, showLastDot = true }: OhlcvSparklineProps) {
  const [measuredWidth, setMeasuredWidth] = useState<number>(width ?? 280)
  const gradId = useId()
  const successRaw = useCSSVariable('--color-success')
  const dangerRaw = useCSSVariable('--color-danger')

  const effectiveWidth = width ?? measuredWidth

  function onLayout(e: LayoutChangeEvent) {
    if (width != null) return
    const next = Math.floor(e.nativeEvent.layout.width)
    if (next > 0 && next !== measuredWidth) setMeasuredWidth(next)
  }

  const geometry = useMemo(() => {
    const closes = [...data]
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((point) => point.close)
    if (closes.length < 2 || effectiveWidth <= 0) return null
    const min = Math.min(...closes)
    const max = Math.max(...closes)
    const range = max - min
    const padY = 4
    const scaleY = (value: number) =>
      range <= 0 ? height / 2 : height - padY - ((value - min) / range) * (height - padY * 2)
    const stepX = (effectiveWidth - 4) / (closes.length - 1)
    const coords = closes.map((close, i) => ({
      x: i * stepX,
      y: scaleY(close),
    }))
    const lineD = `M${coords.map((c) => `${c.x.toFixed(2)},${c.y.toFixed(2)}`).join(' L')}`
    const last = coords[coords.length - 1]
    const areaD = `${lineD} L${last.x.toFixed(2)},${height} L0,${height} Z`
    const trendUp = closes[closes.length - 1] >= closes[0]
    const color = cssColorToRgba(String((trendUp ? successRaw : dangerRaw) ?? ''))
    return {
      lineD,
      areaD,
      trendUp,
      lastX: last.x,
      lastY: last.y,
      color,
    }
  }, [data, effectiveWidth, height, successRaw, dangerRaw])

  if (geometry === null) {
    return (
      <View
        onLayout={onLayout}
        className={cn('w-full rounded-lg bg-muted', className)}
        style={{ height, ...(width != null ? { width } : {}) }}
      />
    )
  }

  return (
    <View
      onLayout={onLayout}
      className={cn('w-full', className)}
      accessible
      accessibilityLabel={`Price sparkline, trending ${geometry.trendUp ? 'up' : 'down'}`}
    >
      <Svg width={effectiveWidth} height={height}>
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={geometry.color} stopOpacity="0.28" />
            <Stop offset="1" stopColor={geometry.color} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Path d={geometry.areaD} fill={`url(#${gradId})`} />
        <Path
          d={geometry.lineD}
          stroke={geometry.color}
          strokeWidth={1.8}
          fill="none"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {showLastDot ? <Circle cx={geometry.lastX} cy={geometry.lastY} r={3} fill={geometry.color} /> : null}
      </Svg>
    </View>
  )
}
