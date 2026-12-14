import * as Clipboard from 'expo-clipboard'
import Slider from '@react-native-community/slider'
import { useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { TokenIntelCard } from './token-intel-card'
import { ClipboardPaste, ShieldCheck } from 'lucide-react-native'
import { AegisMark } from '../../components/brand/aegis-logo'
import { isValidMint, useTokenRisk } from './use-token-risk'
import { getRiskyMint, getSafeTargetMint } from '../vault/vault-addresses'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { ErrorState } from '../../components/ui/states'
import { Toggle } from '../../components/ui/toggle'
import { useVaultProgram } from '../vault/use-vault-program'
import { useVaultQuery } from '../vault/use-vault-query'
import { useWallet } from '../wallet/use-wallet'
import { runHardwareGuardedSwap } from '../../solana/swapBuilder'
import { haptics, TABULAR_NUMS } from '../../theme/tokens'
import { cn } from '../../utils/cn'
import { cssColorToRgba } from '../../utils/css-color'

/** Fallback baseline when the vault is not initialized yet (recommended shield). */
const DEFAULT_BASELINE = {
  maxAutonomousUsd: 50,
  minPoolLiquidityUsd: 10_000,
  maxTop10HolderPct: 80,
  blockMintable: true,
  blockFreezable: true,
} as const

/** u6 fixed-point (USD * 1e6) and percent->bps conversions. */
const usdToE6 = (usd: number): bigint => BigInt(Math.round(usd * 1_000_000))
const e6ToUsd = (e6: bigint): number => Number(e6) / 1_000_000
const pctToBps = (pct: number): number => Math.round(pct * 100)
const bpsToPct = (bps: number): number => bps / 100

/**
 * Risk policy controls + live CoinGecko Risk Scanner with Pre-trade Firewall
 * Decision banner. The sticky Save bar appears only when the user edits a rule.
 */
export function PolicyScreen() {
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? '#8e98a8'))
  const hardwareTextColor = cssColorToRgba(String(useCSSVariable('--color-primary-foreground') ?? '#090b0e'))

  const params = useLocalSearchParams<{ mint?: string }>()
  const deepLinkMint = typeof params.mint === 'string' && isValidMint(params.mint) ? params.mint : null

  const [manualMint, setManualMint] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)
  const scannedMint = manualMint ?? deepLinkMint
  const risk = useTokenRisk(scannedMint)

  const vaultQuery = useVaultQuery()
  const vault = vaultQuery.data
  const savedBaseline = vault?.exists
    ? {
        maxAutonomousUsd: e6ToUsd(vault.maxAutonomousUsdPerHourE6),
        minPoolLiquidityUsd: e6ToUsd(vault.minPoolLiquidityUsdE6),
        maxTop10HolderPct: bpsToPct(vault.maxTop10HolderBps),
        blockMintable: vault.blockMintable,
        blockFreezable: vault.blockFreezable,
      }
    : DEFAULT_BASELINE

  const [draftOverride, setDraftOverride] = useState<null | Partial<{
    maxAutonomousUsd: number
    minPoolLiquidityUsd: number
    maxTop10HolderPct: number
    blockMintable: boolean
    blockFreezable: boolean
  }>>(null)

  const vaultSnapshotId = vault?.exists
    ? `${vault.maxAutonomousUsdPerHourE6}:${vault.minPoolLiquidityUsdE6}:${vault.maxTop10HolderBps}:${vault.blockMintable}:${vault.blockFreezable}`
    : 'default'
  const [lastSnapshotId, setLastSnapshotId] = useState(vaultSnapshotId)
  if (lastSnapshotId !== vaultSnapshotId) {
    setLastSnapshotId(vaultSnapshotId)
    setDraftOverride(null)
  }

  const draft = {
    maxAutonomousUsd: draftOverride?.maxAutonomousUsd ?? savedBaseline.maxAutonomousUsd,
    minPoolLiquidityUsd: draftOverride?.minPoolLiquidityUsd ?? savedBaseline.minPoolLiquidityUsd,
    maxTop10HolderPct: draftOverride?.maxTop10HolderPct ?? savedBaseline.maxTop10HolderPct,
    blockMintable: draftOverride?.blockMintable ?? savedBaseline.blockMintable,
    blockFreezable: draftOverride?.blockFreezable ?? savedBaseline.blockFreezable,
  }

  const dirty = draftOverride != null

  const { setPolicyMutation } = useVaultProgram()

  const wallet = useWallet()
  const [swapPhase, setSwapPhase] = useState<'idle' | 'signing' | 'sending' | 'settled'>('idle')
  const [swapError, setSwapError] = useState<Error | null>(null)
  const [swapSig, setSwapSig] = useState<string | null>(null)

  async function guardedSwap() {
    if (!wallet.address || !scannedMint) return
    setSwapError(null)
    setSwapSig(null)
    try {
      setSwapPhase('signing')
      void haptics.medium()
      const { txSig } = await runHardwareGuardedSwap({
        ownerAddress: wallet.address,
        walletSigner: (
          wallet as unknown as {
            getTransactionSigner: (address: string, minContextSlot?: number) => never
          }
        ).getTransactionSigner(wallet.address, 0),
        amountIn: 1_000_000n,
        targetMint: scannedMint,
      })
      setSwapPhase('settled')
      setSwapSig(txSig)
      void haptics.notify('success')
    } catch (error) {
      setSwapPhase('idle')
      setSwapError(error instanceof Error ? error : new Error(String(error)))
      void haptics.notify('error')
    }
  }

  const savePolicyMutation = {
    ...setPolicyMutation,
    mutate: () =>
      void setPolicyMutation.mutateAsync({
        maxAutonomousUsdPerHourE6: usdToE6(draft.maxAutonomousUsd),
        minPoolLiquidityUsdE6: usdToE6(draft.minPoolLiquidityUsd),
        maxTop10HolderBps: pctToBps(draft.maxTop10HolderPct),
        blockMintable: draft.blockMintable,
        blockFreezable: draft.blockFreezable,
      }),
  }

  function scanValue(raw: string) {
    const value = raw.trim()
    if (!isValidMint(value)) {
      setInputError('That doesn’t look like a Solana address (32–44 base58 chars).')
      return
    }
    setInputError(null)
    setManualMint(value)
  }

  async function pasteAndScan() {
    void haptics.light()
    const clip = (await Clipboard.getStringAsync()).trim()
    if (!clip) {
      setInputError('Clipboard is empty.')
      return
    }
    const match = clip.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/)
    const extracted = match?.[0] ?? clip
    setInput(extracted)
    scanValue(extracted)
  }

  const presetChips: { label: string; mint: string }[] = (() => {
    const chips: { label: string; mint: string }[] = []
    try {
      const risky = getRiskyMint()
      if (risky) chips.push({ label: 'Cupsey (Risky)', mint: risky.toString() })
      const safe = getSafeTargetMint()
      if (safe) chips.push({ label: 'Safe Demo', mint: safe.toString() })
    } catch {
      // Program address not configured — demo chips hidden, mainnet scanning stays.
    }
    chips.push(
      { label: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
      { label: 'WIF', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' },
      { label: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
    )
    return chips
  })()

  const devnetSwappable =
    scannedMint != null &&
    [getRiskyMint()?.toString(), getSafeTargetMint()?.toString()].filter(Boolean).includes(scannedMint)

  const vaultHasEnoughForSwap = (vault?.quoteRaw ?? 0n) >= 1_000_000n

  return (
    <View className="flex-1">
      <View className="px-4 pb-1 pt-3">
        <View className="flex-row items-center gap-2.5">
          <AegisMark size={26} />
          <Text className="text-2xl font-display tracking-tight text-foreground">Policy & Scanner</Text>
        </View>
        <Text className="mt-0.5 text-xs font-body text-muted-foreground">
          CoinGecko pre-trade scanner paired with your immutable onchain vault rules.
        </Text>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} className="flex-1" contentContainerStyle={{ paddingBottom: 16 }}>
        <View className="px-4 pt-2">
          {/* Scanner */}
          <Card variant="elevated" className="mb-3">
            <View className="mb-2 flex-row items-center justify-between">
              <Text className="text-[11px] font-medium text-muted-foreground">CoinGecko Risk Scanner</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Paste contract address from clipboard"
                onPress={() => void pasteAndScan()}
                hitSlop={8}
                className="flex-row items-center gap-1 rounded-md px-1.5 py-0.5 active:bg-muted"
              >
                <ClipboardPaste size={12} color={mutedColor} aria-hidden />
                <Text className="text-[11px] font-medium text-primary">Paste</Text>
              </Pressable>
            </View>
            <View className="flex-row gap-2">
              <TextInput
                value={input}
                onChangeText={(text) => {
                  setInput(text)
                  if (inputError) setInputError(null)
                }}
                placeholder="Paste a token address (CA)"
                placeholderTextColor={mutedColor}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                className="flex-1 rounded-xl border border-border bg-input px-3 py-2 font-mono text-xs text-foreground"
                accessibilityLabel="Token contract address"
              />
              <Button label="Scan" size="sm" onPress={() => scanValue(input)} />
            </View>

            {/* 1-tap quick-scan presets */}
            <View className="mt-2.5 flex-row flex-wrap gap-1.5">
              {presetChips.map((chip) => {
                const selected = scannedMint === chip.mint
                return (
                  <Pressable
                    key={chip.label}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void haptics.light()
                      setInput(chip.mint)
                      setInputError(null)
                      setManualMint(chip.mint)
                      setSwapPhase('idle')
                      setSwapError(null)
                      setSwapSig(null)
                    }}
                    className={cn(
                      'min-h-9 justify-center rounded-full border px-3 py-1 active:opacity-80',
                      selected ? 'border-primary bg-primary/15' : 'border-border bg-muted',
                    )}
                  >
                    <Text className={cn('text-xs font-medium', selected ? 'text-primary' : 'text-foreground')}>
                      {chip.label}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
            {inputError ? <Text className="mt-1.5 text-xs font-body text-danger">{inputError}</Text> : null}

            {scannedMint ? (
              <>
                <TokenIntelCard
                  mint={scannedMint}
                  report={risk.report}
                  ohlcv={risk.ohlcv}
                  isLoading={risk.isLoading}
                  error={risk.error}
                  onRetry={risk.refetch}
                  policy={{
                    minPoolLiquidityUsd: draft.minPoolLiquidityUsd,
                    maxTop10HolderPct: draft.maxTop10HolderPct,
                    blockMintable: draft.blockMintable,
                    blockFreezable: draft.blockFreezable,
                  }}
                  className="mt-3"
                />

                {vault?.exists && risk.report ? (
                  <View className="mt-3">
                    {devnetSwappable ? (
                      vaultHasEnoughForSwap ? (
                        <>
                          <Button
                            variant="hardware"
                            label={
                              swapPhase === 'idle'
                                ? 'Guarded swap · 1.00 USDC (chip co-sign)'
                                : swapPhase === 'signing'
                                  ? 'Approve on the hardware chip…'
                                  : swapPhase === 'sending'
                                    ? 'Broadcasting atomic swap…'
                                    : 'Settled onchain ✓'
                            }
                            icon={<ShieldCheck size={16} color={hardwareTextColor} aria-hidden />}
                            loading={swapPhase === 'signing' || swapPhase === 'sending'}
                            disabled={swapPhase !== 'idle'}
                            onPress={() => void guardedSwap()}
                            className="w-full"
                          />
                          {swapError ? (
                            <ErrorState error={swapError} onRetry={() => void guardedSwap()} className="mt-2" />
                          ) : null}
                          {swapSig ? (
                            <Text className="mt-1.5 text-center font-mono text-[11px] text-success" numberOfLines={1}>
                              {swapSig.slice(0, 18)}… settled ✓
                            </Text>
                          ) : null}
                        </>
                      ) : (
                        <View className="rounded-xl border border-warning/30 bg-warning/10 p-2.5">
                          <Text className="text-center text-xs font-body text-warning">
                            Vault holds 0 USDC — deposit on Vault Home to run a 1.00 USDC hardware-guarded swap.
                          </Text>
                        </View>
                      )
                    ) : (
                      <View className="self-center rounded-full border border-border bg-muted px-3 py-1.5">
                        <Text className="text-xs font-body text-muted-foreground">
                          Mainnet scan only · swap devnet pools above
                        </Text>
                      </View>
                    )}
                  </View>
                ) : null}
              </>
            ) : (
              <Text className="mt-3 text-xs font-body text-muted-foreground">
                Tap a preset above or share any Solana CA from X, DexScreener, or Telegram directly to AEGIS.
              </Text>
            )}
          </Card>

          {/* Policy controls */}
          <Card className="mb-3">
            <Text className="mb-3 text-[11px] font-medium text-muted-foreground">Autonomous Guardrails</Text>

            <PolicySliderRow
              label="Max autonomous per hour"
              value={draft.maxAutonomousUsd}
              format={(v) => `$${v}`}
              min={0}
              max={500}
              step={5}
              onChange={(v: number) => setDraftOverride((d) => ({ ...(d ?? {}), maxAutonomousUsd: v }))}
            />
            <PolicySliderRow
              label="Min pool liquidity"
              value={draft.minPoolLiquidityUsd}
              format={(v) => `$${v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}K` : v}`}
              min={0}
              max={100_000}
              step={1_000}
              onChange={(v: number) => setDraftOverride((d) => ({ ...(d ?? {}), minPoolLiquidityUsd: v }))}
            />
            <PolicySliderRow
              label="Max top-10 holders"
              value={draft.maxTop10HolderPct}
              format={(v) => `${v}%`}
              min={5}
              max={100}
              step={5}
              onChange={(v: number) => setDraftOverride((d) => ({ ...(d ?? {}), maxTop10HolderPct: v }))}
            />

            <View className="mt-2 gap-2">
              <PolicyToggleRow
                label="Block mintable tokens"
                description="Mint authority still active — supply can be printed"
                value={draft.blockMintable}
                onChange={(v: boolean) => setDraftOverride((d) => ({ ...(d ?? {}), blockMintable: v }))}
              />
              <PolicyToggleRow
                label="Block freezable tokens"
                description="Freeze authority still active — funds can be frozen"
                value={draft.blockFreezable}
                onChange={(v: boolean) => setDraftOverride((d) => ({ ...(d ?? {}), blockFreezable: v }))}
              />
            </View>

            {savePolicyMutation.isError ? (
              <ErrorState
                error={savePolicyMutation.error}
                onRetry={() => savePolicyMutation.mutate()}
                className="mt-3"
              />
            ) : null}
          </Card>
        </View>
      </ScrollView>

      {/* Sticky save bar — only shown when dirty, uninitialized, or errored */}
      {(dirty || (vault && !vault.exists) || savePolicyMutation.isError) ? (
        <View className="border-t border-border bg-card px-4 pb-3 pt-2.5">
          {vault && !vault.exists ? (
            <>
              <Text className="text-center text-xs font-body text-warning">
                Deploy your vault first — the policy lives on the vault account.
              </Text>
              <Button
                label="Open Onboarding"
                variant="secondary"
                className="mt-2 w-full"
                onPress={() => {
                  router.push('/onboarding')
                }}
              />
            </>
          ) : (
            <View className="flex-row gap-2">
              {dirty && !savePolicyMutation.isPending ? (
                <Button
                  label="Discard"
                  variant="secondary"
                  onPress={() => {
                    void haptics.light()
                    setDraftOverride(null)
                  }}
                />
              ) : null}
              <Button
                label={savePolicyMutation.isPending ? 'Saving onchain…' : 'Save Policy Onchain'}
                disabled={!dirty || savePolicyMutation.isPending}
                loading={savePolicyMutation.isPending}
                onPress={() => {
                  void haptics.medium()
                  savePolicyMutation.mutate()
                }}
                className="flex-1"
              />
            </View>
          )}
        </View>
      ) : null}
    </View>
  )
}

interface PolicySliderRowProps {
  label: string
  value: number
  format: (value: number) => string
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}

function PolicySliderRow({ label, value, format, min, max, step, onChange }: PolicySliderRowProps) {
  const primaryColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? ''))
  const trackColor = cssColorToRgba(String(useCSSVariable('--color-secondary') ?? ''))

  return (
    <View className="mb-3" accessibilityLabel={`${label}: ${format(value)}`}>
      <View className="mb-1 flex-row items-baseline justify-between">
        <Text className="text-xs font-medium text-muted-foreground">{label}</Text>
        <Text className="font-mono text-sm text-foreground" style={{ fontVariant: [...TABULAR_NUMS] }}>
          {format(value)}
        </Text>
      </View>
      <Slider
        style={{ width: '100%', height: 40 }}
        minimumValue={min}
        maximumValue={max}
        step={step}
        value={value}
        minimumTrackTintColor={primaryColor}
        maximumTrackTintColor={trackColor}
        thumbTintColor={primaryColor}
        onValueChange={onChange}
        onSlidingComplete={() => void haptics.light()}
        accessibilityLabel={label}
      />
    </View>
  )
}

interface PolicyToggleRowProps {
  label: string
  description: string
  value: boolean
  onChange: (value: boolean) => void
}

function PolicyToggleRow({ label, description, value, onChange }: PolicyToggleRowProps) {
  return (
    <View className="flex-row items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted p-3">
      <View className="flex-1">
        <Text className="text-sm font-medium text-foreground">{label}</Text>
        <Text className="text-xs font-body text-muted-foreground">{description}</Text>
      </View>
      <Toggle value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  )
}
