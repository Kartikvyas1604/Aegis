import { View } from 'react-native'
import type { ReactNode } from 'react'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AppTabBar } from './app-tab-bar'

/**
 * Shared shell for the three main surfaces: content area + Chromium tab bar.
 * The tab bar respects the bottom safe inset.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View className="flex-1 bg-background">
      <View className="flex-1">{children}</View>
      <View style={{ paddingBottom: insets.bottom }}>
        <AppTabBar />
      </View>
    </View>
  )
}
