import { useEffect, useState } from 'react'
import { Animated } from 'react-native'
import { cn } from '../../utils/cn'

export interface SkeletonProps {
  className?: string
  /** Accessible description of what is loading ("Loading vault balance"). */
  accessibilityLabel?: string
}

/**
 * Layout-stable loading placeholder — an opacity pulse on a `bg-muted` block.
 * Shape it to the content it stands in for (guideline: card-shaped skeletons,
 * never full-width gray slabs).
 */
export function Skeleton({ className, accessibilityLabel = 'Loading' }: SkeletonProps) {
  // Animated.Value is stable across renders — lazy useState (not useRef) keeps
  // the React Compiler happy about ref access.
  const [opacity] = useState(() => new Animated.Value(0.4))

  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.85, duration: 650, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.4, duration: 650, useNativeDriver: true }),
      ]),
    )
    pulse.start()
    return () => pulse.stop()
  }, [opacity])

  return (
    <Animated.View
      style={{ opacity }}
      className={cn('rounded-lg bg-muted', className)}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="text"
    />
  )
}
