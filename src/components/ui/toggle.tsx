import { Pressable, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue } from 'react-native-reanimated'
import { useEffect } from 'react'
import { cssColorToRgba } from '../../utils/css-color'

export interface ToggleProps {
  value: boolean
  onValueChange: (value: boolean) => void
  accessibilityLabel: string
  /** Disabled state — dims the control and blocks interaction. */
  disabled?: boolean
}

const TRACK_W = 46
const TRACK_H = 28
const THUMB = 22
const TRAVEL = TRACK_W - THUMB - 6

/**
 * The one toggle for AEGIS — a fully theme-tokenized pill (violet ON, muted
 * OFF, paper thumb). Replaces the native Switch whose Android track colors
 * fall back to platform theme greens and don't hot-refresh cleanly.
 */
export function Toggle({ value, onValueChange, accessibilityLabel, disabled = false }: ToggleProps) {
  const trackOn = cssColorToRgba(String(useCSSVariable('--color-primary') ?? ''))
  const trackOff = cssColorToRgba(String(useCSSVariable('--color-border') ?? ''))
  const thumbColor = cssColorToRgba(String(useCSSVariable('--color-foreground') ?? ''))
  const borderColor = cssColorToRgba(String(useCSSVariable('--color-border') ?? ''))
  const reduceMotion = useReducedMotion()

  const x = useSharedValue(value ? TRAVEL : 2)
  useEffect(() => {
    x.value = value ? TRAVEL : 2
  }, [value, x])

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: reduceMotion ? (value ? TRAVEL : 2) : x.value }],
  }))

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      className="min-h-11 justify-center active:opacity-80"
      hitSlop={6}
    >
      <View
        style={{
          width: TRACK_W,
          height: TRACK_H,
          borderRadius: TRACK_H / 2,
          backgroundColor: value ? trackOn : trackOff,
          borderWidth: 1,
          borderColor: value ? trackOn : borderColor,
          justifyContent: 'center',
        }}
      >
        <Animated.View
          style={[
            thumbStyle,
            {
              width: THUMB,
              height: THUMB,
              borderRadius: THUMB / 2,
              backgroundColor: thumbColor,
            },
          ]}
        />
      </View>
    </Pressable>
  )
}
