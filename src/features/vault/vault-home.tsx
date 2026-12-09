import { openURL } from 'expo-linking'
import { RefreshCw, SlidersHorizontal, Waves } from 'lucide-react-native'
import { useEffect, useMemo, useState } from 'react'
import { Text, View } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { useCSSVariable } from 'uniwind'
import { useNetwork } from '../network/use-network'
import { useWallet } from '../wallet/use-wallet'
import { useBalanceQuery } from '../account/data-access/use-balance-query'
import { Attribution } from '../../components/ui/attribution'
import { Badge } from '../../components/ui/badge'
import { AddressChip } from '../../components/ui/address-chip'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { ErrorState } from '../../components/ui/states'
import { FormattedNumber } from '../../components/ui/formatted-number'
import { Skeleton } from '../../components/ui/skeleton'
import { HardCapMeter } from '../../components/hard-cap-meter'
import { proxyClient } from '../../api/proxyClient'
import { haptics } from '../../theme/tokens'
import { cssColorToRgba } from '../../utils/css-color'
import { VaultHero } from './vault-hero'
import { useVaultQuery } from './use-vault-query'
import { useSeekerCheck } from '../seeker/use-seeker-check'
import { getQuoteMint, getVaultProgramId } from './vault-addresses'

export interface VaultHomeProps {
  onOpenPolicy: () => void
  onOpenActivity: () => void
}

/**
 * Vault dashboard (spec §5): wallet chip + seeker hardware badge, the glow
 * hero card, hourly hard-cap meter, quick actions and wallet balance. Every
 * value comes from real sources; loading shows shaped skeletons and any
 * failure renders an inline decoded error with retry.
 */
export function VaultHome({ onOpenPolicy, onOpenActivity }: VaultHomeProps) {
  const { address } = useWallet()
  const { getExplorerUrl, selectedNetwork } = useNetwork()
  const balanceQuery = useBalanceQuery()
  const seekerCheck = useSeekerCheck()
  const queryClient = useQueryClient()

  const programConfigured = useMemo(() => {
    try {
      return getVaultProgramId() != null
    } catch {
      return false
    }
  }, [])
  const quoteMint = useMemo(() => {
    try {
      return getQuoteMint()
    } catch {
      return null
    }
  }, [])
  const vaultQuery = useVaultQuery()
  const vault = vaultQuery.data

  /** Live CoinGecko USD value of the vault quote balance via aegis-proxy. */
  const [proxyPriceUsd, setProxyPriceUsd] = useState<number | null>(null)
  const vaultUsd = useMemo(() => {
    if (proxyPriceUsd == null || vault?.quoteRaw == null) return null
    return proxyPriceUsd * Number(vault.quoteRaw)
  }, [proxyPriceUsd, vault?.quoteRaw])

  // Fetch the quote price only when both the mint and the vault are live.
  const canPrice = programConfigured && quoteMint != null && !!vault?.exists && vault.quoteRaw != null
  useEffect(() => {
    if (!canPrice || !quoteMint) return
    let cancelled = false
    proxyClient
      .tokenRisk(quoteMint)
      .then((report) => {
        if (!cancelled) setProxyPriceUsd(report.priceUsd)
      })
      .catch(() => {
        // No price — the balance stays honest, no USD invented.
        if (!cancelled) setProxyPriceUsd(null)
      })
    return () => {
      cancelled = true
    }
  }, [canPrice, quoteMint])

  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))
  const primaryColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? ''))

  function refresh() {
    void haptics.light()
    void queryClient.invalidateQueries({ queryKey: ['vault'] })
    void queryClient.invalidateQueries({ queryKey: ['balance'] })
    void queryClient.invalidateQueries({ queryKey: ['seeker-sgt'] })
  }

  return (
    <View className="flex-1">
      {/* Header: wordmark + network chip + wallet chip */}
      <View className="px-4 pb-1 pt-3">
        <View className="flex-row items-center justify-between">
          <Text className="text-2xl font-display tracking-wide text-foreground" accessibilityLabel="AEGIS">
            AEGIS
          </Text>
          <View className="flex-row items-center gap-2">
            <Badge severity={selectedNetwork.label === 'Devnet' ? 'warning' : 'safe'} label={selectedNetwork.label} />
            {address ? <AddressChip address={address} label="Wallet" showExplorer={false} /> : null}
          </View>
        </View>
      </View>

      <View className="px-4 pb-6 pt-1">
        {/* Seeker hardware badge — only when the real SGT check verifies */}
        {seekerCheck.data?.verified ? (
          <View className="mb-3 flex-row items-center gap-2 rounded-xl border border-hardware/30 bg-hardware/10 px-3 py-2">
            <Text className="text-xs font-body tracking-wide text-hardware">Seeker SGT Verified — Priority Guard</Text>
          </View>
        ) : null}

        {/* Hero */}
        {!programConfigured ? (
          <Card className="mb-3">
            <Text className="text-sm font-body text-foreground">Vault program not linked</Text>
            <Text className="mt-1 text-xs font-body text-muted-foreground">
              This build has no AegisVault program address. Deploy the Anchor program (GATE 2), then set
              EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID in .env — everything binds automatically.
            </Text>
          </Card>
        ) : vaultQuery.isPending ? (
          <Skeleton className="mb-3 h-40 rounded-xl" accessibilityLabel="Loading vault" />
        ) : vaultQuery.isError ? (
          <ErrorState error={vaultQuery.error} onRetry={() => void vaultQuery.refetch()} className="mb-3" />
        ) : vault ? (
          <VaultHero
            vault={vault}
            programConfigured={programConfigured}
            quoteSymbol={vault.quoteMint ? 'USDC' : 'SOL'}
            vaultUsd={vaultUsd}
            onOpenExplorer={() => void openURL(getExplorerUrl(`address/${vault.address}`))}
            className="mb-3"
          />
        ) : null}

        {/* Hourly hard cap meter (data lands with GATE 2 policy decode) */}
        {programConfigured ? (
          <HardCapMeter value={null} max={null} symbol={quoteMint ? 'USDC' : 'SOL'} className="mb-3" />
        ) : null}

        {/* Wallet balance */}
        <Card className="mb-3">
          <View className="flex-row items-baseline justify-between">
            <Text className="text-xs uppercase tracking-widest text-muted-foreground">Wallet balance</Text>
            {balanceQuery.isFetching ? <RefreshCw size={12} color={mutedColor} aria-hidden /> : null}
          </View>
          {balanceQuery.isPending ? (
            <Skeleton className="mt-2 h-6 w-28" accessibilityLabel="Loading wallet balance" />
          ) : (
            <FormattedNumber
              value={balanceQuery.data != null ? Number(balanceQuery.data) / 1e9 : null}
              type="token_amount"
              context="detailed"
              className="mt-1 text-xl"
            />
          )}
          {balanceQuery.data === 0n ? (
            <Text className="mt-1 text-xs font-body text-warning">
              No SOL for fees. Use the faucet link on the Policy screen or during onboarding.
            </Text>
          ) : null}
        </Card>

        {/* Quick actions */}
        <View className="mb-3 flex-row gap-2">
          <Button
            variant="secondary"
            label="Policy"
            icon={<SlidersHorizontal size={16} color={primaryColor} aria-hidden />}
            onPress={() => {
              void haptics.light()
              onOpenPolicy()
            }}
            className="flex-1"
          />
          <Button
            variant="secondary"
            label="Activity"
            icon={<Waves size={16} color={primaryColor} aria-hidden />}
            onPress={() => {
              void haptics.light()
              onOpenActivity()
            }}
            className="flex-1"
          />
          <Button
            variant="secondary"
            label="Refresh"
            icon={<RefreshCw size={16} color={mutedColor} aria-hidden />}
            onPress={refresh}
          />
        </View>

        <Attribution className="pb-2" />
      </View>
    </View>
  )
}
