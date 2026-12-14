import { LinearGradient } from 'expo-linear-gradient'
import { ExternalLink, Lock, ShieldCheck, ShieldOff } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import type { VaultSnapshot } from './use-vault-query'
import { FormattedNumber } from '../../components/ui/formatted-number'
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
  /** Live autonomous agent worker status from proxy relay (null = unknown). */
  agentOnline?: boolean | null
  onOpenExplorer: () => void
  className?: string
}

type VaultState = 'not-configured' | 'not-initialized' | 'armed'

/**
 * The money card. Ambient top violet glow (`--color-glow` -> `--color-card`)
 * with live Shield + Agent status pill, accurate USD/USDC balance, and
 * vault Explorer access.
 */
export function VaultHero({
  vault,
  programConfigured,
  quoteSymbol,
  vaultUsd,
  agentOnline = null,
  onOpenExplorer,
  className,
}: VaultHeroProps) {
  const glowColor = cssColorToRgba(String(useCSSVariable('--color-glow') ?? '#1c032b'))
  const cardColor = cssColorToRgba(String(useCSSVariable('--color-card') ?? '#0a010f'))
  const successColor = cssColorToRgba(String(useCSSVariable('--color-success') ?? '#4ade80'))
  const warningColor = cssColorToRgba(String(useCSSVariable('--color-warning') ?? '#fbbf24'))
  const dangerColor = cssColorToRgba(String(useCSSVariable('--color-danger') ?? '#f87171'))
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? '#9b8fad'))

  const state: VaultState = !programConfigured ? 'not-configured' : !vault.exists ? 'not-initialized' : 'armed'

  const quoteValue =
    vault.quoteMint && vault.quoteRaw != null ? Number(vault.quoteRaw) / 10 ** vault.quoteDecimals : null

  const dotColor =
    state === 'armed'
      ? agentOnline === false
        ? warningColor
        : successColor
      : state === 'not-initialized'
        ? warningColor
        : dangerColor

  const statusText =
    state === 'armed'
      ? agentOnline === true
        ? 'Shield Armed · Agent Online'
        : agentOnline === false
          ? 'Shield Armed · Agent Offline'
          : 'Shield Armed'
      : state === 'not-initialized'
        ? 'Vault Not Initialized'
        : 'Program Not Linked'

  return (
    <View
      className={cn(
        'overflow-hidden rounded-2xl border bg-card',
        state === 'armed' ? 'border-primary/25' : 'border-border',
        className,
      )}
    >
      <LinearGradient
        colors={[glowColor, cardColor]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 0.85 }}
        className="p-5"
      >
        <View className="mb-3 flex-row items-center justify-between">
          <View className="flex-row items-center gap-2 rounded-full border border-border bg-background/70 px-2.5 py-1">
            <View className="h-2 w-2 rounded-full" style={{ backgroundColor: dotColor }} />
            <Text className="text-xs font-medium text-foreground">{statusText}</Text>
          </View>
          {state === 'armed' ? (
            <ShieldCheck size={18} color={successColor} aria-hidden />
          ) : state === 'not-configured' ? (
            <Lock size={18} color={mutedColor} aria-hidden />
          ) : (
            <ShieldOff size={18} color={mutedColor} aria-hidden />
          )}
        </View>

        {/* Primary value: USD when CoinGecko-priced, else token amount */}
        {vaultUsd != null ? (
          <View>
            <FormattedNumber
              value={vaultUsd}
              type="fiat_value"
              context="detailed"
              className="text-4xl tracking-tight"
              adjustsFontSizeToFit
            />
            {quoteValue != null ? (
              <Text
                className="mt-1 font-mono text-sm text-muted-foreground"
                style={{ fontVariant: [...TABULAR_NUMS] }}
                numberOfLines={1}
              >
                {quoteValue.toFixed(2)} {quoteSymbol}
                {' · priced by CoinGecko'}
              </Text>
            ) : null}
          </View>
        ) : quoteValue != null ? (
          <View>
            <FormattedNumber
              value={quoteValue}
              type="token_amount"
              context="detailed"
              className="text-4xl tracking-tight"
              adjustsFontSizeToFit
            />
            <Text className="mt-1 font-mono text-xs text-muted-foreground" style={{ fontVariant: [...TABULAR_NUMS] }}>
              {quoteSymbol} · Vault balance
            </Text>
          </View>
        ) : (
          <View>
            <FormattedNumber
              value={Number(vault.lamports) / 1e9}
              type="token_amount"
              context="detailed"
              className="text-4xl tracking-tight"
              adjustsFontSizeToFit
            />
            <Text className="mt-1 font-mono text-xs text-muted-foreground" style={{ fontVariant: [...TABULAR_NUMS] }}>
              Vault native SOL
            </Text>
          </View>
        )}

        <View className="mt-3 flex-row items-center justify-between border-t border-border/60 pt-2.5">
          <AddressChip address={vault.address} label="Vault" showCopy showExplorer={false} />
          {state !== 'not-configured' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open vault in Solana Explorer"
              onPress={onOpenExplorer}
              hitSlop={8}
              className="flex-row items-center gap-1 rounded-lg px-2 py-1 active:bg-muted"
            >
              <Text className="text-xs font-medium text-muted-foreground">Explorer</Text>
              <ExternalLink size={13} color={mutedColor} aria-hidden />
            </Pressable>
          ) : null}
        </View>
      </LinearGradient>
    </View>
  )
}
