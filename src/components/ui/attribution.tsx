import { Text, View, Pressable } from 'react-native'
import { openURL } from 'expo-linking'
import { cn } from '../../utils/cn'

export interface AttributionProps {
  className?: string
}

/**
 * Mandatory CoinGecko attribution (AGENTS.md v2.1 rule 7): every screen and
 * surface showing prices, liquidity, holders, PnL, or security data renders
 * this. Tappable — CoinGecko's brand guidelines require the attribution to
 * link to their API page, and a visible link is honest attribution.
 */
export function Attribution({ className }: AttributionProps) {
  return (
    <View className={cn('flex-row items-center justify-center py-2', className)}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Data powered by CoinGecko API — open the CoinGecko API page"
        onPress={() => void openURL('https://www.coingecko.com/en/api')}
        hitSlop={6}
      >
        <Text className="text-xs font-body text-muted-foreground underline decoration-muted-foreground">
          Data powered by CoinGecko API
        </Text>
      </Pressable>
    </View>
  )
}
