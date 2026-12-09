import * as Clipboard from 'expo-clipboard'
import { openURL } from 'expo-linking'
import { Check, Copy, ExternalLink } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { useNetwork } from '../../features/network/use-network'
import { haptics } from '../../theme/tokens'
import { truncateAddress } from '../../utils/format'
import { cn } from '../../utils/cn'
import { cssColorToRgba } from '../../utils/css-color'

export interface AddressChipProps {
  address: string
  /** What this address is ("Vault", "Owner") — prepended in the accessibility label. */
  label?: string
  showCopy?: boolean
  showExplorer?: boolean
  className?: string
}

/**
 * Truncated mono address. Tap the text to copy; icon buttons copy and open
 * the cluster-aware explorer. Icons are small but padded + hitSloped to stay
 * above the 40px touch-target floor.
 */
export function AddressChip({ address, label, showCopy = true, showExplorer = true, className }: AddressChipProps) {
  const { getExplorerUrl } = useNetwork()
  const [copied, setCopied] = useState(false)
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))
  const successColor = cssColorToRgba(String(useCSSVariable('--color-success') ?? ''))

  async function copy() {
    await Clipboard.setStringAsync(address)
    setCopied(true)
    void haptics.light()
    setTimeout(() => setCopied(false), 1600)
  }

  const a11y = `Copy ${label ?? 'address'} ${truncateAddress(address)}`

  return (
    <View className={cn('flex-row items-center gap-0.5', className)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y}
        onPress={() => void copy()}
        className="min-h-11 shrink justify-center"
      >
        <Text className="font-mono text-xs text-muted-foreground" numberOfLines={1}>
          {truncateAddress(address)}
        </Text>
      </Pressable>
      {showCopy ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : a11y}
          onPress={() => void copy()}
          hitSlop={10}
          className="shrink-0 p-2"
        >
          {copied ? (
            <Check size={15} color={successColor} aria-hidden />
          ) : (
            <Copy size={15} color={mutedColor} aria-hidden />
          )}
        </Pressable>
      ) : null}
      {showExplorer ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${label ?? 'address'} in Solana Explorer`}
          onPress={() => void openURL(getExplorerUrl(`address/${address}`))}
          hitSlop={10}
          className="shrink-0 p-2"
        >
          <ExternalLink size={15} color={mutedColor} aria-hidden />
        </Pressable>
      ) : null}
    </View>
  )
}
