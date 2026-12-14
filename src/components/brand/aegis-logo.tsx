import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg'
import { Text, View } from 'react-native'
import { useId } from 'react'
import { cn } from '../../utils/cn'

export interface AegisMarkProps {
  size?: number
}

/**
 * The AEGIS mark — a sharp geometric Shield-A Crest (pointed A-chevron peak,
 * lower shield cradle, and floating diamond ward core) over a deep violet halo
 * on the void-black rounded canvas. 100% filled polygons, zero strokes —
 * identical to assets/images/icon.svg, Android adaptive icon, splash, and widget.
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
          <Stop offset="0" stopColor="#E0C0FF" />
          <Stop offset="0.5" stopColor="#A855F7" />
          <Stop offset="1" stopColor="#8E05C2" />
        </LinearGradient>
        <LinearGradient id={baseGradId} x1="0" y1="0.56" x2="0" y2="0.88">
          <Stop offset="0" stopColor="#9812D0" />
          <Stop offset="0.5" stopColor="#700B97" />
          <Stop offset="1" stopColor="#4E0870" />
        </LinearGradient>
        <LinearGradient id={coreGradId} x1="0" y1="0.43" x2="0" y2="0.68">
          <Stop offset="0" stopColor="#F5ECFF" />
          <Stop offset="0.5" stopColor="#C68CFC" />
          <Stop offset="1" stopColor="#A855F7" />
        </LinearGradient>
        <RadialGradient id={haloId} cx="0.5" cy="0.48" r="0.46">
          <Stop offset="0" stopColor="#480872" stopOpacity="0.72" />
          <Stop offset="1" stopColor="#000000" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width="100" height="100" rx="22" fill="#000000" />
      <Circle cx="50" cy="48" r="46" fill={`url(#${haloId})`} />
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
  /** Wordmark size in px (Inter bold). Default 18. */
  textSize?: number
  className?: string
}

/** Mark + wordmark lockup. Wordmark is Inter bold with wide tracking. */
export function AegisLogo({ markSize = 26, textSize = 18, className }: AegisLogoProps) {
  return (
    <View
      className={cn('flex-row items-center gap-2.5', className)}
      accessibilityRole="header"
      accessibilityLabel="AEGIS"
    >
      <AegisMark size={markSize} />
      <Text
        className="font-bold text-foreground"
        style={{ fontSize: textSize, letterSpacing: textSize * 0.16, lineHeight: textSize * 1.35 }}
      >
        AEGIS
      </Text>
    </View>
  )
}
