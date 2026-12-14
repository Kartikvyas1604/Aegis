import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import { Text, View } from 'react-native'
import { useId } from 'react'
import { cn } from '../../utils/cn'

export interface AegisMarkProps {
  size?: number
}

/**
 * The AEGIS mark: an ember shield with an "A" negative, on the ink canvas.
 * Fixed brand colors (not theme tokens) so the mark stays identical in both
 * themes — it IS the brand. Same geometry as assets/images/icon.svg.
 */
export function AegisMark({ size = 28 }: AegisMarkProps) {
  const gradientId = useId()
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible accessibilityLabel="AEGIS logo">
      <Defs>
        <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#FD7014" />
          <Stop offset="1" stopColor="#C2520A" />
        </LinearGradient>
      </Defs>
      <Rect width="24" height="24" rx="5.4" fill="#222831" />
      <Path
        d="M12 3.1 L18.9 5.9 V11.2 C18.9 15.8 15.9 19.3 12 21 C8.1 19.3 5.1 15.8 5.1 11.2 V5.9 Z"
        fill={`url(#${gradientId})`}
        stroke="#EEEEEE"
        strokeWidth="0.72"
        strokeLinejoin="round"
      />
      <Path
        d="M12 6.1 L16 7.7 V11.2 C16 13.9 14.4 16.2 12 17.4 C9.6 16.2 8 13.9 8 11.2 V7.7 Z"
        fill="#222831"
        opacity="0.34"
      />
      <Path d="M12 8.2 L14.6 12.9 H9.4 Z" fill="#EEEEEE" />
      <Rect x="11.3" y="12.9" width="1.4" height="1.9" fill="#EEEEEE" />
    </Svg>
  )
}

export interface AegisLogoProps {
  markSize?: number
  /** Wordmark size in px (Inter bold). Default 20. */
  textSize?: number
  className?: string
}

/** Mark + wordmark lockup. Wordmark is Inter bold with wide tracking — the
 * professional identity, replacing the retired decorative display font. */
export function AegisLogo({ markSize = 26, textSize = 18, className }: AegisLogoProps) {
  return (
    <View
      className={cn('flex-row items-center gap-2', className)}
      accessibilityRole="header"
      accessibilityLabel="AEGIS"
    >
      <AegisMark size={markSize} />
      <Text
        className="font-bold text-foreground"
        style={{ fontSize: textSize, letterSpacing: textSize * 0.14, lineHeight: textSize * 1.4 }}
      >
        AEGIS
      </Text>
    </View>
  )
}
