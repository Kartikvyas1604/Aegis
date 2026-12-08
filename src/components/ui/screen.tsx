import { ScrollView, View } from 'react-native'
import type { ReactNode } from 'react'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { cn } from '../../utils/cn'

export interface ScreenProps {
  children: ReactNode
  /** Vertically scrollable content (default true). */
  scroll?: boolean
  /** Applies the shared 16px page gutter. */
  padded?: boolean
  className?: string
}

/**
 * The one screen scaffold: brand background, safe-area insets, shared gutter.
 * Header, sections and footers are composed by each feature screen.
 */
export function Screen({ children, scroll = true, padded = true, className }: ScreenProps) {
  const insets = useSafeAreaInsets()
  const inner = cn('flex-1', padded && 'px-4 pb-6', className)

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      {scroll ? (
        <ScrollView showsVerticalScrollIndicator={false} alwaysBounceVertical={false}>
          <View className={cn(padded && 'px-4 pb-6')}>{children}</View>
        </ScrollView>
      ) : (
        <View className={inner}>{children}</View>
      )}
    </View>
  )
}
