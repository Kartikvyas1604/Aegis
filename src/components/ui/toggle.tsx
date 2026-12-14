import { Pressable, View } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue } from 'react-native-reanimated'
import { useEffect } from 'react'
import { cn } from '../../utils/cn'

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
const TRAVEL = TRACK_W - THUMB - 4

/**
 * The one toggle for AEGIS. Colors come from compiled className tokens
 * (violet ON / hairline-off OFF, paper thumb) — build-time resolved, so no
 * runtime lookup can blend or fall back to foreign colors on any platform.
 * The thumb travels with Reanimated, honoring the OS reduce-motion setting.
 */
export function Toggle({ value, onValueChange, accessibilityLabel, disabled = false }: ToggleProps) {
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
        className={cn('justify-center border', value ? 'border-primary bg-primary' : 'border-border bg-secondary')}
        style={{ width: TRACK_W, height: TRACK_H, borderRadius: TRACK_H / 2 }}
      >
        <Animated.View style={[thumbStyle]}>
          <View className="rounded-full bg-foreground" style={{ width: THUMB, height: THUMB }} />
        </Animated.View>
      </View>
    </Pressable>
  )
}
