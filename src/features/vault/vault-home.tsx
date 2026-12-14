import { openURL } from 'expo-linking'
import { RefreshCw } from 'lucide-react-native'

import { useEffect, useMemo } from 'react'
import { ScrollView, Text, View } from 'react-native'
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
import { AegisLogo } from '../../components/brand/aegis-logo'
import { HardCapMeter } from '../../components/hard-cap-meter'
import { haptics } from '../../theme/tokens'
import { cssColorToRgba } from '../../utils/css-color'
import { useQuotePriceUsd } from './use-quote-price'
import { VaultHero } from './vault-hero'
import { useVaultQuery } from './use-vault-query'
import { useVaultProgram } from './use-vault-program'
import { configureWidget, isWidgetModuleAvailable } from '../../../modules/widget-config'
import { proxyBaseUrl, ProxyNotConfiguredError } from '../../api/proxyClient'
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

  // Push the live proxy + vault config into the native home-screen widget
  // whenever the vault arms (real native state, real refresh broadcast).
  useEffect(() => {
    if (!isWidgetModuleAvailable() || !vault?.exists) return
    let proxyUrl: string | null = null
    try {
      proxyUrl = proxyBaseUrl()
    } catch (error) {
      if (error instanceof ProxyNotConfiguredError) return
      throw error
    }
    void configureWidget(proxyUrl, vault.address.toString())
  }, [vault?.exists, vault?.address])
  const quoteMintStr = quoteMint?.toString() ?? null
  const canPrice = programConfigured && quoteMint != null && !!vault?.exists && vault.quoteRaw != null
  const quotePriceQuery = useQuotePriceUsd(quoteMintStr, canPrice)

  /** Live CoinGecko USD value of the vault quote balance via aegis-proxy.
   * Raw units → real units (÷ 10^decimals) BEFORE pricing — raw * price is
   * a million-fold overstatement for 6-decimal tokens. */
  const vaultUsd =
    quotePriceQuery.data != null && vault?.quoteRaw != null
      ? quotePriceQuery.data * (Number(vault.quoteRaw) / 10 ** vault.quoteDecimals)
      : null

  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))

  function refresh() {
    void haptics.light()
    void queryClient.invalidateQueries({ queryKey: ['vault'] })
    void queryClient.invalidateQueries({ queryKey: ['balance'] })
    void queryClient.invalidateQueries({ queryKey: ['seeker-sgt'] })
  }

  return (
    <View className="flex-1">
      {/* Header: wordmark + network chip, then the wallet chip on its own row */}
      <View className="px-4 pb-1 pt-3">
        <View className="flex-row items-center justify-between">
          <AegisLogo markSize={30} textSize={19} />
          <Badge severity={selectedNetwork.label === 'Devnet' ? 'warning' : 'safe'} label={selectedNetwork.label} />
        </View>
        {address ? <AddressChip address={address} label="Wallet" showExplorer={false} className="mt-1" /> : null}
      </View>

      <ScrollView showsVerticalScrollIndicator={false} className="flex-1" contentContainerStyle={{ paddingBottom: 8 }}>
        <View className="px-4 pt-1">
          {/* Seeker hardware badge — only when the real SGT check verifies */}
          {seekerCheck.data?.verified ? (
            <View className="mb-3 flex-row items-center gap-2 rounded-xl border border-hardware/30 bg-hardware/10 px-3 py-2">
              <Text className="text-xs font-body tracking-wide text-hardware">
                Seeker SGT Verified — Priority Guard
              </Text>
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

          {/* Hourly hard cap meter — REAL onchain values from the vault state */}
          {programConfigured && vault?.exists ? (
            <HardCapMeter
              value={Number(vault.spentInWindowQuote) / 10 ** vault.quoteDecimals}
              max={Number(vault.hardCapQuotePerHour) / 10 ** vault.quoteDecimals}
              symbol={quoteMint ? 'USDC' : 'SOL'}
              className="mb-3"
            />
          ) : null}

          {/* Wallet balance */}
          <Card className="mb-3">
            <View className="flex-row items-baseline justify-between">
              <Text className="text-[11px] font-medium text-muted-foreground">Wallet balance</Text>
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
              onPress={() => {
                void haptics.light()
                onOpenPolicy()
              }}
              className="flex-1"
            />
            <Button
              variant="secondary"
              label="Activity"
              onPress={() => {
                void haptics.light()
                onOpenActivity()
              }}
              className="flex-1"
            />
            <Button variant="secondary" label="Refresh" onPress={refresh} />
          </View>

          {/* Zero-balance vault: the agent (and the guarded swap) have nothing
              to trade — fund it in two owner-signed txs. */}
          {vault?.exists && vault.quoteRaw === 0n ? <VaultFundCard /> : null}

          <Attribution className="pb-2" />
        </View>
      </ScrollView>
    </View>
  )
}

/** Fund card for an armed-but-empty vault: capped faucet airdrop → deposit. */
function VaultFundCard() {
  const { fundDemoTokensMutation, depositMutation } = useVaultProgram()
  const funded = fundDemoTokensMutation.isPending || depositMutation.isPending
  return (
    <Card className="mb-3">
      <Text className="text-sm font-body text-foreground">Fund the vault</Text>
      <Text className="mt-1 text-xs font-body text-muted-foreground">
        The vault holds 0 quote tokens. Two owner-signed transactions: a capped devnet faucet airdrop to your wallet,
        then a deposit into the vault-owned account.
      </Text>
      <Button
        label={funded ? 'Funding vault…' : 'Airdrop + deposit 10.00'}
        loading={funded}
        className="mt-3 w-full"
        onPress={() => {
          void haptics.medium()
          void (async () => {
            try {
              await fundDemoTokensMutation.mutateAsync(100_000_000n)
              await depositMutation.mutateAsync(10_000_000n)
            } catch (error) {
              console.error('vault fund failed:', error instanceof Error ? error.message : error)
            }
          })()
        }}
      />
      {fundDemoTokensMutation.isError || depositMutation.isError ? (
        <ErrorState
          error={fundDemoTokensMutation.error ?? depositMutation.error}
          onRetry={() => {
            void (async () => {
              try {
                if (fundDemoTokensMutation.isError) await fundDemoTokensMutation.mutateAsync(100_000_000n)
                if (depositMutation.isError) await depositMutation.mutateAsync(10_000_000n)
              } catch (error) {
                throw error instanceof Error ? error : new Error(String(error))
              }
            })().catch(() => undefined)
          }}
          className="mt-3"
        />
      ) : null}
    </Card>
  )
}
