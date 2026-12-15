import { openURL } from 'expo-linking'
import { ArrowDownLeft, ArrowUpRight, ChevronRight, RefreshCw, TrendingUp, X } from 'lucide-react-native'
import { useEffect, useMemo, useState } from 'react'
import { Modal, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { useCSSVariable } from 'uniwind'
import { useNetwork } from '../network/use-network'
import { useWallet } from '../wallet/use-wallet'
import { useBalanceQuery } from '../account/data-access/use-balance-query'
import { useAgentStatus } from '../activity/use-agent-status'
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
import { haptics, TABULAR_NUMS } from '../../theme/tokens'
import { cn } from '../../utils/cn'
import { cssColorToRgba } from '../../utils/css-color'
import { useQuotePriceUsd } from './use-quote-price'
import { VaultHero } from './vault-hero'
import { useVaultQuery } from './use-vault-query'
import { useOwnerQuoteBalance, useVaultProgram } from './use-vault-program'
import { useVaultSummary } from './use-vault-summary'
import { configureWidget, isWidgetModuleAvailable } from '../../../modules/widget-config'
import { proxyBaseUrl, ProxyNotConfiguredError } from '../../api/proxyClient'
import { useSeekerCheck } from '../seeker/use-seeker-check'
import { getQuoteMint, getVaultProgramId } from './vault-addresses'

export interface VaultHomeProps {
  onOpenPolicy: () => void
  onOpenActivity: () => void
}

type TransferMode = 'deposit' | 'withdraw' | null

/**
 * Vault dashboard: hero card with live agent status, real Deposit/Withdraw
 * actions, hourly hard-cap meter, compact 3-stat policy strip, CoinGecko
 * owner wallet PnL, and SOL fee balance with pull-to-refresh.
 */
export function VaultHome({ onOpenPolicy }: VaultHomeProps) {
  const { address } = useWallet()
  const { getExplorerUrl, selectedNetwork } = useNetwork()
  const balanceQuery = useBalanceQuery()
  const seekerCheck = useSeekerCheck()
  const agentStatus = useAgentStatus()
  const queryClient = useQueryClient()
  const [transferMode, setTransferMode] = useState<TransferMode>(null)
  const [refreshing, setRefreshing] = useState(false)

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
  const vaultPubkey = vault?.exists ? vault.address.toString() : null
  const summaryQuery = useVaultSummary(vaultPubkey)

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

  const vaultUsd =
    quotePriceQuery.data != null && quotePriceQuery.data > 0 && vault?.quoteRaw != null
      ? quotePriceQuery.data * (Number(vault.quoteRaw) / 10 ** vault.quoteDecimals)
      : null

  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? '#8e98a8'))
  const ctaColor = cssColorToRgba(String(useCSSVariable('--color-cta-foreground') ?? '#ffffff'))
  const fgColor = cssColorToRgba(String(useCSSVariable('--color-foreground') ?? '#f3f5f8'))
  const primaryColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? '#60a5fa'))

  async function onRefresh() {
    setRefreshing(true)
    void haptics.light()
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['vault'] }),
        queryClient.invalidateQueries({ queryKey: ['vault-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['balance'] }),
        queryClient.invalidateQueries({ queryKey: ['owner-quote-balance'] }),
        queryClient.invalidateQueries({ queryKey: ['seeker-sgt'] }),
        queryClient.invalidateQueries({ queryKey: ['agent-status'] }),
      ])
    } finally {
      setRefreshing(false)
    }
  }

  const quoteSymbol = vault?.quoteMint ? 'USDC' : 'SOL'
  const vaultQuoteAmount =
    vault?.quoteRaw != null ? Number(vault.quoteRaw) / 10 ** vault.quoteDecimals : 0

  const ownerPnl = summaryQuery.data?.ownerPnl ?? null
  const hasPnlData =
    ownerPnl != null && (ownerPnl.pnlUsd != null || ownerPnl.realizedUsd != null || ownerPnl.unrealizedUsd != null)

  return (
    <View className="flex-1">
      {/* Header: wordmark + network badge, then wallet chip */}
      <View className="px-4 pb-1 pt-3">
        <View className="flex-row items-center justify-between">
          <AegisLogo markSize={30} textSize={19} />
          <Badge severity={selectedNetwork.label === 'Devnet' ? 'warning' : 'safe'} label={selectedNetwork.label} />
        </View>
        {address ? <AddressChip address={address} label="Wallet" showExplorer={false} className="mt-1" /> : null}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{ paddingBottom: 16 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void onRefresh()}
            tintColor={primaryColor}
          />
        }
      >
        <View className="px-4 pt-1">
          {/* Seeker hardware badge — only when real SGT check verifies */}
          {seekerCheck.data?.verified ? (
            <View className="mb-3 flex-row items-center gap-2 rounded-xl border border-hardware/30 bg-hardware/10 px-3 py-2">
              <Text className="text-xs font-medium tracking-wide text-hardware">
                Seeker SGT Verified — Priority Guard
              </Text>
            </View>
          ) : null}

          {/* Hero */}
          {!programConfigured ? (
            <Card className="mb-3">
              <Text className="text-sm font-medium text-foreground">Vault program not linked</Text>
              <Text className="mt-1 text-xs font-body text-muted-foreground">
                This build has no AegisVault program address set in `.env`.
              </Text>
            </Card>
          ) : vaultQuery.isPending ? (
            <Skeleton className="mb-3 h-44 rounded-2xl" accessibilityLabel="Loading vault" />
          ) : vaultQuery.isError ? (
            <ErrorState error={vaultQuery.error} onRetry={() => void vaultQuery.refetch()} className="mb-3" />
          ) : vault ? (
            <VaultHero
              vault={vault}
              programConfigured={programConfigured}
              quoteSymbol={quoteSymbol}
              vaultUsd={vaultUsd}
              agentOnline={agentStatus.online}
              onOpenExplorer={() => void openURL(getExplorerUrl(`address/${vault.address}`))}
              className="mb-3"
            />
          ) : null}

          {/* Real Vault Actions: Deposit & Withdraw */}
          {programConfigured && vault?.exists ? (
            <View className="mb-3 flex-row gap-2.5">
              <Button
                variant="primary"
                label="Deposit"
                icon={<ArrowDownLeft size={16} color={ctaColor} aria-hidden />}
                onPress={() => {
                  void haptics.light()
                  setTransferMode('deposit')
                }}
                className="flex-1"
              />
              <Button
                variant="secondary"
                label="Withdraw"
                icon={<ArrowUpRight size={16} color={fgColor} aria-hidden />}
                disabled={vaultQuoteAmount <= 0}
                onPress={() => {
                  void haptics.light()
                  setTransferMode('withdraw')
                }}
                className="flex-1"
              />
            </View>
          ) : null}

          {/* Hourly hard cap meter — REAL onchain values */}
          {programConfigured && vault?.exists ? (
            <HardCapMeter
              value={Number(vault.spentInWindowQuote) / 10 ** vault.quoteDecimals}
              max={Number(vault.hardCapQuotePerHour) / 10 ** vault.quoteDecimals}
              symbol={quoteSymbol}
              className="mb-3"
            />
          ) : null}

          {/* At-a-glance 3-stat Policy Summary Strip */}
          {programConfigured && vault?.exists ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View active vault policy rules"
              onPress={() => {
                void haptics.light()
                onOpenPolicy()
              }}
              className="mb-3 rounded-2xl border border-border bg-card p-3.5 active:bg-secondary/60"
            >
              <View className="mb-2 flex-row items-center justify-between">
                <Text className="text-[11px] font-medium text-muted-foreground">Active Firewall Policy</Text>
                <View className="flex-row items-center gap-0.5">
                  <Text className="text-[11px] font-medium text-primary">Edit</Text>
                  <ChevronRight size={13} color={primaryColor} aria-hidden />
                </View>
              </View>
              <View className="flex-row gap-2">
                <View className="flex-1 rounded-xl bg-muted px-2.5 py-2">
                  <Text className="text-[10px] font-medium text-muted-foreground">Hourly Cap</Text>
                  <Text
                    className="mt-0.5 font-mono text-sm text-foreground"
                    style={{ fontVariant: [...TABULAR_NUMS] }}
                  >
                    ${Math.round(Number(vault.maxAutonomousUsdPerHourE6) / 1e6)}
                  </Text>
                </View>
                <View className="flex-1 rounded-xl bg-muted px-2.5 py-2">
                  <Text className="text-[10px] font-medium text-muted-foreground">Min Liquidity</Text>
                  <Text
                    className="mt-0.5 font-mono text-sm text-foreground"
                    style={{ fontVariant: [...TABULAR_NUMS] }}
                  >
                    ${(() => {
                      const liq = Number(vault.minPoolLiquidityUsdE6) / 1e6
                      return liq >= 1000 ? `${(liq / 1000).toFixed(liq % 1000 === 0 ? 0 : 1)}K` : Math.round(liq)
                    })()}
                  </Text>
                </View>
                <View className="flex-1 rounded-xl bg-muted px-2.5 py-2">
                  <Text className="text-[10px] font-medium text-muted-foreground">Holders Max</Text>
                  <Text
                    className="mt-0.5 font-mono text-sm text-foreground"
                    style={{ fontVariant: [...TABULAR_NUMS] }}
                  >
                    {Math.round(vault.maxTop10HolderBps / 100)}%
                  </Text>
                </View>
              </View>
            </Pressable>
          ) : null}

          {/* CoinGecko Owner Wallet PnL (when available) or Live Market + Blocked Telemetry */}
          {programConfigured && vault?.exists ? (
            hasPnlData ? (
              <Card variant="subtle" className="mb-3">
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-1.5">
                    <TrendingUp size={13} color={primaryColor} aria-hidden />
                    <Text className="text-[11px] font-medium text-muted-foreground">Wallet PnL · CoinGecko</Text>
                  </View>
                  {summaryQuery.isFetching ? <RefreshCw size={12} color={mutedColor} aria-hidden /> : null}
                </View>
                <View className="mt-1.5 flex-row items-baseline justify-between">
                  <FormattedNumber
                    value={ownerPnl?.pnlUsd}
                    type="fiat_value"
                    context="detailed"
                    sign="always"
                    className={cn(
                      'text-lg',
                      (ownerPnl?.pnlUsd ?? 0) >= 0 ? 'text-success' : 'text-danger',
                    )}
                  />
                  {ownerPnl?.realizedUsd != null ? (
                    <Text
                      className="font-mono text-xs text-muted-foreground"
                      style={{ fontVariant: [...TABULAR_NUMS] }}
                    >
                      Realized ${ownerPnl.realizedUsd.toFixed(2)}
                    </Text>
                  ) : null}
                </View>
              </Card>
            ) : (
              <Card variant="subtle" className="mb-3">
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-1.5">
                    <TrendingUp size={13} color={primaryColor} aria-hidden />
                    <Text className="text-[11px] font-medium text-muted-foreground">Live Telemetry · CoinGecko</Text>
                  </View>
                  {summaryQuery.isFetching ? <RefreshCw size={12} color={mutedColor} aria-hidden /> : null}
                </View>
                {summaryQuery.isPending && quotePriceQuery.isPending ? (
                  <Skeleton className="mt-2 h-5 w-36" accessibilityLabel="Loading live market telemetry" />
                ) : (
                  <View className="mt-1.5 flex-row items-baseline justify-between">
                    <View className="flex-row items-baseline gap-1.5">
                      <Text className="text-xs font-medium text-muted-foreground">{quoteSymbol}</Text>
                      <FormattedNumber
                        value={
                          quotePriceQuery.data ??
                          (summaryQuery.data?.quotePriceUsd && summaryQuery.data.quotePriceUsd > 0
                            ? summaryQuery.data.quotePriceUsd
                            : null)
                        }
                        type="token_price"
                        context="detailed"
                        className="text-base"
                      />
                    </View>
                    <Text
                      className="font-mono text-xs text-muted-foreground"
                      style={{ fontVariant: [...TABULAR_NUMS] }}
                    >
                      {summaryQuery.data?.blockedCount ?? 0} attacks blocked
                    </Text>
                  </View>
                )}
              </Card>
            )
          ) : null}

          {/* Native SOL fee balance — compact hairline row */}
          <Card variant="subtle" className="mb-3">
            <View className="flex-row items-center justify-between">
              <Text className="text-[11px] font-medium text-muted-foreground">Fee balance (SOL)</Text>
              {balanceQuery.isPending ? (
                <Skeleton className="h-4 w-20" accessibilityLabel="Loading wallet SOL balance" />
              ) : (
                <View className="flex-row items-center gap-1.5">
                  <FormattedNumber
                    value={balanceQuery.data != null ? Number(balanceQuery.data) / 1e9 : null}
                    type="token_amount"
                    context="detailed"
                    className="text-sm"
                  />
                  <Text className="font-mono text-xs text-muted-foreground">SOL</Text>
                </View>
              )}
            </View>
            {balanceQuery.data === 0n ? (
              <Text className="mt-1 text-xs font-body text-warning">
                0 SOL for transaction fees — fund via devnet faucet.
              </Text>
            ) : null}
          </Card>

          <Attribution className="pb-2" />
        </View>
      </ScrollView>

      {/* Deposit / Withdraw Modal Sheet */}
      {vault?.exists ? (
        <VaultTransferModal
          mode={transferMode}
          vaultBalance={vaultQuoteAmount}
          quoteDecimals={vault.quoteDecimals}
          quoteSymbol={quoteSymbol}
          onClose={() => setTransferMode(null)}
        />
      ) : null}
    </View>
  )
}

interface VaultTransferModalProps {
  mode: TransferMode
  vaultBalance: number
  quoteDecimals: number
  quoteSymbol: string
  onClose: () => void
}

const PRESET_AMOUNTS = ['1', '5', '10'] as const

function VaultTransferModal({ mode, vaultBalance, quoteDecimals, quoteSymbol, onClose }: VaultTransferModalProps) {
  const { depositMutation, withdrawMutation, fundDemoTokensMutation } = useVaultProgram()
  const ownerQuoteQuery = useOwnerQuoteBalance()
  const [amountText, setAmountText] = useState('5')
  const [localError, setLocalError] = useState<string | null>(null)
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))

  if (!mode) return null

  const isDeposit = mode === 'deposit'
  const ownerBalance =
    ownerQuoteQuery.data != null ? Number(ownerQuoteQuery.data) / 10 ** quoteDecimals : 0
  const maxAvailable = isDeposit ? ownerBalance : vaultBalance
  const activeMutation = isDeposit ? depositMutation : withdrawMutation
  const busy = activeMutation.isPending || fundDemoTokensMutation.isPending

  async function submit() {
    setLocalError(null)
    const parsed = Number(amountText.trim())
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setLocalError('Enter a valid amount greater than zero.')
      return
    }
    const raw = BigInt(Math.round(parsed * 10 ** quoteDecimals))
    if (!isDeposit && parsed > vaultBalance) {
      setLocalError(`Insufficient vault balance (${vaultBalance.toFixed(2)} ${quoteSymbol} available).`)
      return
    }
    if (isDeposit && ownerQuoteQuery.data != null && raw > ownerQuoteQuery.data) {
      setLocalError(`Wallet only has ${ownerBalance.toFixed(2)} ${quoteSymbol}. Mint devnet USDC below first.`)
      return
    }
    try {
      void haptics.medium()
      await activeMutation.mutateAsync(raw)
      void haptics.notify('success')
      onClose()
    } catch (error) {
      console.warn(`${mode} failed:`, error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-background/85">
        <Pressable accessibilityLabel="Close sheet" onPress={onClose} className="flex-1" />
        <View className="rounded-t-2xl border-t border-border bg-card px-4 pb-8 pt-4">
          <View className="mb-3 flex-row items-center justify-between">
            <Text className="text-lg font-display text-foreground">
              {isDeposit ? `Deposit ${quoteSymbol}` : `Withdraw ${quoteSymbol}`}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              hitSlop={10}
              className="p-2"
            >
              <X size={18} color={mutedColor} aria-hidden />
            </Pressable>
          </View>

          <Text className="text-xs font-body text-muted-foreground">
            {isDeposit
              ? `Wallet available: ${ownerBalance.toFixed(2)} ${quoteSymbol}`
              : `Vault available: ${vaultBalance.toFixed(2)} ${quoteSymbol} (owner-only withdrawal)`}
          </Text>

          <View className="mt-3 flex-row items-center gap-2 rounded-xl border border-border bg-input px-3 py-2.5">
            <TextInput
              value={amountText}
              onChangeText={(t) => {
                setAmountText(t)
                if (localError) setLocalError(null)
              }}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={mutedColor}
              className="flex-1 font-mono text-2xl text-foreground"
              style={{ fontVariant: [...TABULAR_NUMS] }}
              accessibilityLabel={`${mode} amount in ${quoteSymbol}`}
            />
            <Text className="font-mono text-sm text-muted-foreground">{quoteSymbol}</Text>
          </View>

          <View className="mt-2.5 flex-row gap-2">
            {PRESET_AMOUNTS.map((preset) => (
              <Button
                key={preset}
                size="sm"
                variant="secondary"
                label={`${preset} ${quoteSymbol}`}
                className="flex-1"
                onPress={() => {
                  void haptics.light()
                  setAmountText(preset)
                  setLocalError(null)
                }}
              />
            ))}
            <Button
              size="sm"
              variant="secondary"
              label="Max"
              onPress={() => {
                void haptics.light()
                const factor = 10 ** quoteDecimals
                const floored = Math.floor(maxAvailable * factor) / factor
                setAmountText(floored > 0 ? String(floored) : '0')
                setLocalError(null)
              }}
            />
          </View>

          {localError ? <Text className="mt-2 text-xs font-body text-danger">{localError}</Text> : null}

          {activeMutation.isError ? (
            <ErrorState error={activeMutation.error} onRetry={() => void submit()} className="mt-3" />
          ) : null}

          {isDeposit && ownerBalance < 1 ? (
            <Button
              variant="secondary"
              size="sm"
              label={fundDemoTokensMutation.isPending ? 'Minting devnet USDC…' : 'Mint 100 devnet USDC (faucet)'}
              loading={fundDemoTokensMutation.isPending}
              className="mt-3 w-full"
              onPress={() => {
                void haptics.medium()
                void fundDemoTokensMutation.mutateAsync(100_000_000n)
              }}
            />
          ) : null}

          <Button
            variant="primary"
            size="lg"
            label={
              activeMutation.isPending
                ? isDeposit
                  ? 'Depositing via MWA…'
                  : 'Withdrawing via MWA…'
                : isDeposit
                  ? `Deposit ${amountText || '0'} ${quoteSymbol}`
                  : `Withdraw ${amountText || '0'} ${quoteSymbol}`
            }
            loading={busy}
            className="mt-4 w-full"
            onPress={() => void submit()}
          />
        </View>
      </View>
    </Modal>
  )
}
