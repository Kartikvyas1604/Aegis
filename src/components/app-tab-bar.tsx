import { Pressable, Text, View } from 'react-native'
import { Shield, SlidersHorizontal, Activity } from 'lucide-react-native'
import type { LucideIcon } from 'lucide-react-native'
import { usePathname, useRouter } from 'expo-router'
import { useCSSVariable } from 'uniwind'
import { cssColorToRgba } from '../utils/css-color'
import { cn } from '../utils/cn'

interface TabDef {
  route: string
  label: string
  icon: LucideIcon
}

const TABS: TabDef[] = [
  { route: '/', label: 'Vault', icon: Shield },
  { route: '/policy', label: 'Policy', icon: SlidersHorizontal },
  { route: '/activity', label: 'Activity', icon: Activity },
]

/**
 * Chromium-styled bottom bar: mono uppercase labels, 44px+ targets, hairline
 * separator. Active tab is tinted with the brand primary.
 */
export function AppTabBar() {
  const pathname = usePathname()
  const router = useRouter()
  const primaryColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? ''))
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))

  return (
    <View
      className="flex-row border-t border-border bg-background/95 px-3 pt-1.5"
      style={{ paddingBottom: 6 }}
      accessibilityRole="tablist"
    >
      {TABS.map((tab) => {
        const active = pathname === tab.route || (tab.route === '/' && pathname === '/')
        const Icon = tab.icon
        const color = active ? primaryColor : mutedColor
        return (
          <Pressable
            key={tab.route}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={tab.label}
            onPress={() => router.replace(tab.route as never)}
            className="min-h-12 flex-1 items-center justify-center gap-0.5 rounded-lg focus:outline-2 focus:outline-ring active:bg-muted"
          >
            <Icon size={20} color={color} aria-hidden />
            <Text
              className={cn(
                'text-xs font-body tracking-widest uppercase',
                active ? 'text-primary' : 'text-muted-foreground',
              )}
            >
              {tab.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
