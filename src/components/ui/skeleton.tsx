import { useEffect, useState } from 'react'
import { AccessibilityInfo, Animated } from 'react-native'
import { cn } from '../../utils/cn'

export interface SkeletonProps {
  className?: string
  /** Accessible description of what is loading ("Loading vault balance"). */
  accessibilityLabel?: string
}

/**
 * Layout-stable loading placeholder — an opacity pulse on a `bg-muted` block.
 * Shape it to the content it stands in for (guideline: card-shaped skeletons,
 * never full-width gray slabs). The pulse honors the OS reduce-motion setting.
 */
export function Skeleton({ className, accessibilityLabel = 'Loading' }: SkeletonProps) {
  // Animated.Value is stable across renders — lazy useState (not useRef) keeps
  // the React Compiler happy about ref access.
  const [opacity] = useState(() => new Animated.Value(0.4))
  const [reduceMotion, setReduceMotion] = useState(false)

  useEffect(() => {
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion)
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (reduceMotion) return
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.85, duration: 650, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.4, duration: 650, useNativeDriver: true }),
      ]),
    )
    pulse.start()
    return () => pulse.stop()
  }, [opacity, reduceMotion])

  return (
    <Animated.View
      style={reduceMotion ? { opacity: 0.6 } : { opacity }}
      className={cn('rounded-lg bg-muted', className)}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="text"
    />
  )
}
