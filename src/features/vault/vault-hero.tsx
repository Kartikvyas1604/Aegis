import { LinearGradient } from 'expo-linear-gradient'
import { ExternalLink, Lock, ShieldCheck, ShieldOff } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import type { VaultSnapshot } from './use-vault-query'
import { FormattedNumber } from '../../components/ui/formatted-number'
import { Badge } from '../../components/ui/badge'
import { AddressChip } from '../../components/ui/address-chip'
import { TABULAR_NUMS } from '../../theme/tokens'
import { cn } from '../../utils/cn'
import { cssColorToRgba } from '../../utils/css-color'

export interface VaultHeroProps {
  vault: VaultSnapshot
  programConfigured: boolean
  quoteSymbol: string
  /** Vault quote value in USD (live CoinGecko) — null when no proxy price. */
  vaultUsd: number | null
  onOpenExplorer: () => void
  className?: string
}

type VaultState = 'not-configured' | 'not-initialized' | 'armed'

/**
 * The money card. Subtle brand glow (vault-glow gradient) over `bg-card`.
 * Status reads honestly: NOT CONFIGURED → NOT INITIALIZED → ARMED, each with
 * its own severity badge, address, and explorer access.
 */
export function VaultHero({
  vault,
  programConfigured,
  quoteSymbol,
  vaultUsd,
  onOpenExplorer,
  className,
}: VaultHeroProps) {
  const glowColor = cssColorToRgba(String(useCSSVariable('--color-glow') ?? '#0A1A10'))
  const cardColor = cssColorToRgba(String(useCSSVariable('--color-card') ?? '#0F0F0F'))
  const successColor = cssColorToRgba(String(useCSSVariable('--color-success') ?? ''))
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))

  const state: VaultState = !programConfigured ? 'not-configured' : !vault.exists ? 'not-initialized' : 'armed'
  const statusLabel =
    state === 'armed' ? 'Shield armed' : state === 'not-initialized' ? 'Vault not initialized' : 'Program not linked'

  /** Real token units — raw onchain amount ÷ 10^decimals (raw units would
   * display 1M× overstated for a 6-decimal token). */
  const quoteValue = vault.quoteMint && vault.quoteRaw != null ? Number(vault.quoteRaw) / 10 ** vault.quoteDecimals : null

  return (
    <LinearGradient
      colors={[cardColor, glowColor]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      className={cn('rounded-2xl border border-border bg-card p-5', className)}
    >
      <View className="mb-3 flex-row items-center justify-between">
        <Badge
          severity={state === 'armed' ? 'safe' : state === 'not-initialized' ? 'warning' : 'blocked'}
          label={statusLabel}
        />
        {state === 'armed' ? (
          <ShieldCheck size={18} color={successColor} aria-hidden />
        ) : state === 'not-configured' ? (
          <Lock size={18} color={mutedColor} aria-hidden />
        ) : (
          <ShieldOff size={18} color={mutedColor} aria-hidden />
        )}
      </View>

      {/* Primary value: USD when CoinGecko-priced, else the token amount. */}
      {vaultUsd != null ? (
        <View>
          <FormattedNumber
            value={vaultUsd}
            type="fiat_value"
            context="detailed"
            className="text-3xl"
            adjustsFontSizeToFit
          />
          {quoteValue != null ? (
            <Text
              className="mt-0.5 font-mono text-sm text-muted-foreground"
              style={{ fontVariant: [...TABULAR_NUMS] }}
              numberOfLines={1}
            >
              {quoteValue.toFixed(2)} {quoteSymbol}
            </Text>
          ) : null}
        </View>
      ) : quoteValue != null ? (
        <FormattedNumber
          value={quoteValue}
          type="token_amount"
          context="detailed"
          className="text-3xl"
          adjustsFontSizeToFit
        />
      ) : (
        <FormattedNumber
          value={Number(vault.lamports) / 1e9}
          type="token_amount"
          context="detailed"
          className="text-3xl"
          adjustsFontSizeToFit
        />
      )}
      <Text className="mt-0.5 font-mono text-xs text-muted-foreground" style={{ fontVariant: [...TABULAR_NUMS] }}>
        {vault.quoteMint ? `Vault ${quoteSymbol}` : 'Vault native SOL'}
        {vaultUsd != null ? ' · priced by CoinGecko' : ''}
      </Text>

      <View className="mt-3 flex-row items-center justify-between">
        <AddressChip address={vault.address} label="Vault" showCopy />
        {state !== 'not-configured' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open vault in Solana Explorer"
            onPress={onOpenExplorer}
            hitSlop={8}
            className="p-2"
          >
            <ExternalLink size={15} color={mutedColor} aria-hidden />
          </Pressable>
        ) : null}
      </View>
    </LinearGradient>
  )
}
