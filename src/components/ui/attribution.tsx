import { Text, View } from 'react-native'
import { cn } from '../../utils/cn'

export interface AttributionProps {
  className?: string
}

/**
 * Mandatory CoinGecko attribution (AGENTS.md v2.1 rule 7): every screen and
 * surface showing prices, liquidity, holders, PnL, or security data renders
 * this. Keep it visible, never decorative-only.
 */
export function Attribution({ className }: AttributionProps) {
  return (
    <View className={cn('flex-row items-center justify-center py-2', className)}>
      <Text className="text-xs font-body text-muted-foreground" accessibilityLabel="Data powered by CoinGecko API">
        Data powered by CoinGecko API
      </Text>
    </View>
  )
}
