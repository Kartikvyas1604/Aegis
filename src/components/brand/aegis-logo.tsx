import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg'
import { Text, View } from 'react-native'
import { useId } from 'react'
import { cn } from '../../utils/cn'

export interface AegisMarkProps {
  size?: number
}

/**
 * The AEGIS mark — Titanium Cobalt Shield-A Crest (cobalt A-chevron peak,
 * machined deep-cobalt shield cradle, and ice-cyan diamond biometric core)
 * over a subtle cobalt depth halo on the anodized titanium (#090B0E) tile.
 */
export function AegisMark({ size = 28 }: AegisMarkProps) {
  const topGradId = useId()
  const baseGradId = useId()
  const coreGradId = useId()
  const haloId = useId()

  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible accessibilityLabel="AEGIS logo">
      <Defs>
        <LinearGradient id={topGradId} x1="0" y1="0.14" x2="0" y2="0.62">
          <Stop offset="0" stopColor="#93C5FD" />
          <Stop offset="0.5" stopColor="#3B82F6" />
          <Stop offset="1" stopColor="#2563EB" />
        </LinearGradient>
        <LinearGradient id={baseGradId} x1="0" y1="0.56" x2="0" y2="0.88">
          <Stop offset="0" stopColor="#2563EB" />
          <Stop offset="0.5" stopColor="#1E40AF" />
          <Stop offset="1" stopColor="#1E3A8A" />
        </LinearGradient>
        <LinearGradient id={coreGradId} x1="0" y1="0.43" x2="0" y2="0.68">
          <Stop offset="0" stopColor="#ECFEFF" />
          <Stop offset="0.5" stopColor="#67E8F9" />
          <Stop offset="1" stopColor="#22D3EE" />
        </LinearGradient>
        <RadialGradient id={haloId} cx="0.5" cy="0.46" r="0.48">
          <Stop offset="0" stopColor="#1D4ED8" stopOpacity="0.76" />
          <Stop offset="1" stopColor="#090B0E" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width="100" height="100" rx="22" fill="#090B0E" />
      <Circle cx="50" cy="46" r="48" fill={`url(#${haloId})`} />
      <Path d="M50 14 L79 53 L68.5 60.5 L50 32.5 L31.5 60.5 L21 53 Z" fill={`url(#${topGradId})`} />
      <Path
        d="M24.5 59.5 L33.5 65.8 L50 77.2 L66.5 65.8 L75.5 59.5 L69.5 71.5 L50 86.5 L30.5 71.5 Z"
        fill={`url(#${baseGradId})`}
      />
      <Path d="M50 44.5 L58 56.5 L50 67 L42 56.5 Z" fill={`url(#${coreGradId})`} />
    </Svg>
  )
}

export interface AegisLogoProps {
  markSize?: number
  /** Wordmark size in px (Space Grotesk bold). Default 18. */
  textSize?: number
  className?: string
}

/** Mark + wordmark lockup. Wordmark uses Space Grotesk Bold with wide tracking. */
export function AegisLogo({ markSize = 26, textSize = 18, className }: AegisLogoProps) {
  return (
    <View
      className={cn('flex-row items-center gap-2.5', className)}
      accessibilityRole="header"
      accessibilityLabel="AEGIS"
    >
      <AegisMark size={markSize} />
      <Text
        className="font-display text-foreground"
        style={{ fontSize: textSize, letterSpacing: textSize * 0.16, lineHeight: textSize * 1.35 }}
      >
        AEGIS
      </Text>
    </View>
  )
}
