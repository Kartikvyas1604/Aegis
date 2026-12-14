import { Pressable, Text, View } from 'react-native'
import { Shield, SlidersHorizontal, Activity } from 'lucide-react-native'
import type { LucideIcon } from 'lucide-react-native'
import { usePathname, useRouter } from 'expo-router'
import { useCSSVariable } from 'uniwind'
import { haptics } from '../theme/tokens'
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
 * Machined titanium bottom navigation bar: steel hairline separator, crisp
 * cobalt active indicator pill, 48px touch targets, and subtle haptic tick.
 */
export function AppTabBar() {
  const pathname = usePathname()
  const router = useRouter()
  const primaryColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? '#60a5fa'))
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? '#8e98a8'))

  return (
    <View
      className="flex-row border-t border-border bg-card/95 px-3 pt-1"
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
            onPress={() => {
              if (!active) {
                void haptics.light()
                router.replace(tab.route as never)
              }
            }}
            className="min-h-12 flex-1 items-center justify-center gap-1 rounded-xl focus:outline-2 focus:outline-ring active:bg-muted/70"
          >
            <View className={cn('h-0.5 w-6 rounded-full', active ? 'bg-primary' : 'bg-transparent')} />
            <Icon size={19} color={color} aria-hidden />
            <Text className={cn('text-[11px] font-medium', active ? 'text-primary' : 'text-muted-foreground')}>
              {tab.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
