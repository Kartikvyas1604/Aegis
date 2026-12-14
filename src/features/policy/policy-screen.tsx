import Slider from '@react-native-community/slider'
import { useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { ScrollView, Text, TextInput, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { TokenIntelCard } from './token-intel-card'
import { ShieldCheck } from 'lucide-react-native'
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
import { haptics } from '../../theme/tokens'
import { cssColorToRgba } from '../../utils/css-color'

/** Fallback baseline when the vault is not initialized yet (recommended shield). */
const DEFAULT_BASELINE = {
  maxAutonomousUsd: 25,
  minPoolLiquidityUsd: 10_000,
  maxTop10HolderPct: 35,
  blockMintable: true,
  blockFreezable: true,
} as const

/** u6 fixed-point (USD * 1e6) and percent→bps conversions. */
const usdToE6 = (usd: number): bigint => BigInt(Math.round(usd * 1_000_000))
const e6ToUsd = (e6: bigint): number => Number(e6) / 1_000_000
const pctToBps = (pct: number): number => Math.round(pct * 100)
const bpsToPct = (bps: number): number => bps / 100

/**
 * Risk policy controls (spec §5B2): three policy sliders + mint/freeze block
 * toggles, sticky "Save Policy Onchain" CTA that only activates when dirty,
 * and the CoinGecko risk scanner. Baselines are the REAL onchain policy once
 * the vault exists; the draft stays local until the onchain save confirms.
 */
export function PolicyScreen() {
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))
  const ctaLabelColor = cssColorToRgba(String(useCSSVariable('--color-primary-foreground') ?? ''))

  // Share-sheet deep link (aegis://policy?mint=CA from shared text).
  const params = useLocalSearchParams<{ mint?: string }>()
  const deepLinkMint = typeof params.mint === 'string' && isValidMint(params.mint) ? params.mint : null

  // Scanner — paste a CA, validate base58, fetch live CoinGecko data.
  // The Share-Sheet deep link seeds the scanner: derive the effective scan
  // from the URL param during render (no cascading effect).
  const [manualMint, setManualMint] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)
  const scannedMint = manualMint ?? deepLinkMint
  const risk = useTokenRisk(scannedMint)

  // Real onchain vault state → saved-policy baseline.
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

  // Policy draft — single state object; a new onchain baseline RESETS the
  // draft via the keyed-reset pattern (vaultSnapshotId changes after a save
  // or fresh fetch, and the component remounts the draft from it — no
  // setState-in-effect).
  const [draftOverride, setDraftOverride] = useState<null | Partial<{
    maxAutonomousUsd: number
    minPoolLiquidityUsd: number
    maxTop10HolderPct: number
    blockMintable: boolean
    blockFreezable: boolean
  }>>(null)

  // Changing the baseline throws away the stale override (the draft re-arms
  // from the fresh onchain values) — derived, no effect needed.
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

  // Real onchain save via set_policy (owner-signed, MWA). The vault must
  // exist first — the screen surfaces that honestly when it doesn't.
  const { setPolicyMutation } = useVaultProgram()

  // 1-tap guarded swap (spec §5B2): the hardware chip signs the canonical
  // intent and the wallet (fee payer) broadcasts the atomic flash-guard tx.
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
        amountIn: 1_000_000n, // 1.000000 quote — the demo trade size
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

  function scan() {
    const value = input.trim()
    if (!isValidMint(value)) {
      setInputError('That doesn’t look like a Solana address (32–44 base58 chars).')
      return
    }
    setInputError(null)
    setManualMint(value)
  }

  // 1-tap presets: two devnet demo mints (REAL pools → guarded swap works)
  // plus famous mainnet CAs (live CoinGecko intelligence; no devnet pool, so
  // the guarded swap is disabled with an honest note instead of crashing).
  const presetChips: { label: string; mint: string }[] = (() => {
    const chips: { label: string; mint: string }[] = []
    try {
      const risky = getRiskyMint()
      if (risky) chips.push({ label: 'Demo risky', mint: risky.toString() })
      const safe = getSafeTargetMint()
      if (safe) chips.push({ label: 'Demo safe', mint: safe.toString() })
    } catch {
      // Program address not configured — demo chips hidden, scanning stays.
    }
    chips.push(
      // All three verified live against CoinGecko's /coins endpoints.
      { label: 'WIF', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' },
      { label: 'BONK', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
      { label: 'JUP', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
    )
    return chips
  })()
  const devnetSwappable =
    scannedMint != null &&
    [getRiskyMint()?.toString(), getSafeTargetMint()?.toString()].filter(Boolean).includes(scannedMint)

  return (
    <View className="flex-1">
      <View className="px-4 pb-1 pt-3">
        <Text className="text-2xl font-display tracking-tight text-foreground">Policy</Text>
        <Text className="mt-0.5 text-xs font-body text-muted-foreground">
          The shield rules. Saves go onchain and are immutable — only your fingerprint can co-sign past them.
        </Text>
      </View>

      {/* Scrollable content — the CTA stays pinned below (spec §5B2 sticky CTA) */}
      <ScrollView showsVerticalScrollIndicator={false} className="flex-1" contentContainerStyle={{ paddingBottom: 8 }}>
        <View className="px-4">
          {/* Scanner */}
          <Card className="mb-3">
            <Text className="mb-2 text-[11px] font-medium text-muted-foreground">CoinGecko risk scanner</Text>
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
                className="flex-1 rounded-lg border border-border bg-input px-3 py-2 font-mono text-xs text-foreground"
                accessibilityLabel="Token contract address"
              />
              <Button label="Scan" size="sm" onPress={() => void scan()} />
            </View>
            {/* 1-tap presets: demo mints (real devnet pools) + verified mainnet CAs */}
            <View className="mt-2 flex-row flex-wrap gap-1.5">
              {presetChips.map((chip) => (
                <Button
                  key={chip.label}
                  label={chip.label}
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    void haptics.light()
                    setInput(chip.mint)
                    setInputError(null)
                    setManualMint(chip.mint)
                  }}
                />
              ))}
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
                  className="mt-3"
                />

                {/* 1-tap guarded swap — hardware chip + wallet fee payer.
                    Only enabled for mints with a REAL devnet AMM pool (the
                    two demo mints): any other CA gets live mainnet
                    intelligence, but the swap would revert with "Account not
                    found" — say so instead of crashing. */}
                {vault?.exists && risk.report ? (
                  <View className="mt-3">
                    {devnetSwappable ? (
                      <>
                        <Button
                          label={
                            swapPhase === 'idle'
                              ? 'Guarded swap · 1.00 (hardware chip)'
                              : swapPhase === 'signing'
                                ? 'Approve on the hardware chip…'
                                : swapPhase === 'sending'
                                  ? 'Broadcasting atomic swap…'
                                  : 'Settled onchain ✓'
                          }
                          icon={<ShieldCheck size={16} color={ctaLabelColor} aria-hidden />}
                          loading={swapPhase === 'signing' || swapPhase === 'sending'}
                          disabled={swapPhase !== 'idle'}
                          onPress={() => void guardedSwap()}
                          className="w-full"
                        />
                        {swapError ? (
                          <ErrorState error={swapError} onRetry={() => void guardedSwap()} className="mt-2" />
                        ) : null}
                        {swapSig ? (
                          <Text className="mt-1 text-center font-mono text-[11px] text-success" numberOfLines={1}>
                            {swapSig.slice(0, 18)}… settled ✓
                          </Text>
                        ) : null}
                      </>
                    ) : (
                      <Text className="text-center text-xs font-body text-warning">
                        Live mainnet intelligence only — the devnet demo has AMM pools for the two demo tokens, so the
                        hardware-guarded swap is enabled for those.
                      </Text>
                    )}
                    {risk.report.level === 'blocked' ? (
                      <Text className="mt-1 text-center text-[11px] font-body text-danger">
                        This token tripped the policy — the chip signature will NOT bypass the vault: the swap reverts
                        unless you co-sign, and the vault still enforces the hard cap.
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : (
              <Text className="mt-2 text-xs font-body text-muted-foreground">
                Paste any Solana CA to see live CoinGecko security data before you touch it.
              </Text>
            )}
          </Card>

          {/* Policy controls */}
          <Card className="mb-3">
            <Text className="mb-3 text-[11px] font-medium text-muted-foreground">Autonomous guardrails</Text>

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

      {/* Sticky save CTA — activates only when dirty AND the vault exists */}
      <View className="border-t border-border bg-background px-4 pb-3 pt-2">
        {vault && !vault.exists ? (
          <>
            <Text className="text-center text-xs font-body text-warning">
              Deploy your vault first (Onboarding → Step 3) — the policy lives on the vault account.
            </Text>
            <Button
              label="Go to onboarding"
              variant="secondary"
              className="mt-2 w-full"
              onPress={() => {
                router.push('/onboarding')
              }}
            />
          </>
        ) : (
          <>
            <Button
              label={savePolicyMutation.isPending ? 'Saving policy onchain…' : 'Save Policy Onchain'}
              disabled={!dirty || savePolicyMutation.isPending}
              onPress={() => {
                void haptics.medium()
                savePolicyMutation.mutate()
              }}
              className="w-full"
            />
            {!dirty && !savePolicyMutation.isError ? (
              <Text className="mt-1.5 text-center text-xs font-body text-muted-foreground">
                Draft matches the active policy. Touch a control to edit.
              </Text>
            ) : null}
          </>
        )}
      </View>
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
  const trackColor = cssColorToRgba(String(useCSSVariable('--color-muted') ?? ''))

  return (
    <View className="mb-3" accessibilityLabel={`${label}: ${format(value)}`}>
      <View className="mb-1 flex-row items-baseline justify-between">
        <Text className="text-[11px] font-medium text-muted-foreground">{label}</Text>
        <Text className="font-mono text-sm text-foreground" style={{ fontVariant: ['tabular-nums'] }}>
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
    <View className="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-muted p-3">
      <View className="flex-1">
        <Text className="text-sm font-body text-foreground">{label}</Text>
        <Text className="text-xs font-body text-muted-foreground">{description}</Text>
      </View>
      <Toggle value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  )
}
