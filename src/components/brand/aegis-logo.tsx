import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg'
import { Text, View } from 'react-native'
import { useId } from 'react'
import { cn } from '../../utils/cn'

export interface AegisMarkProps {
  size?: number
}

/**
 * The AEGIS mark — an angular "A" monogram (two gradient legs + crossbar and a
 * center ward tick) over a deep violet halo on the void-black canvas. Fixed
 * brand colors so the mark is identical in both themes — it IS the brand.
 * Same geometry as assets/images/icon.svg.
 */
export function AegisMark({ size = 28 }: AegisMarkProps) {
  const gradientId = useId()
  const haloId = useId()
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible accessibilityLabel="AEGIS logo">
      <Defs>
        <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#C084FC" />
          <Stop offset="0.55" stopColor="#8E05C2" />
          <Stop offset="1" stopColor="#700B97" />
        </LinearGradient>
        <RadialGradient id={haloId} cx="0.5" cy="0.42" r="0.55">
          <Stop offset="0" stopColor="#3E065F" stopOpacity="0.55" />
          <Stop offset="1" stopColor="#000000" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width="24" height="24" rx="5.4" fill="#000000" />
      <Circle cx="12" cy="10.4" r="7.4" fill={`url(#${haloId})`} />
      <Path
        d="M6.4 18.2 L12 5.4 L17.6 18.2"
        fill="none"
        stroke={`url(#${gradientId})`}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M8.7 14.6 H15.3" stroke="#C084FC" strokeWidth="1.9" strokeLinecap="round" />
      <Path d="M12 5.4 V10.1" stroke="#C084FC" strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />
    </Svg>
  )
}

export interface AegisLogoProps {
  markSize?: number
  /** Wordmark size in px (Inter bold). Default 20. */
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
