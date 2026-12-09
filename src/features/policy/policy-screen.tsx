import Slider from '@react-native-community/slider'
import { Save, Share2, ShieldCheck } from 'lucide-react-native'
import { useState } from 'react'
import { Switch, ScrollView, Text, TextInput, View } from 'react-native'
import { useMutation } from '@tanstack/react-query'
import { useCSSVariable } from 'uniwind'
import { TokenIntelCard } from './token-intel-card'
import { isValidMint, useTokenRisk } from './use-token-risk'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { ErrorState } from '../../components/ui/states'
import { VaultClientPendingError } from '../vault/use-vault-program'
import { haptics } from '../../theme/tokens'
import { cssColorToRgba } from '../../utils/css-color'

// Saved-policy baselines (onchain values once GATE 2 decode lands — the
// draft-vs-saved diff drives the sticky CTA).
const SAVED_BASELINE = {
  maxAutonomousUsd: 25,
  minPoolLiquidityUsd: 10_000,
  maxTop10HolderPct: 35,
  blockMintable: true,
  blockFreezable: true,
} as const

/**
 * Risk policy controls (spec §5B2): three policy sliders + mint/freeze block
 * toggles, sticky "Save Policy Onchain" CTA that only activates when dirty,
 * and the CoinGecko risk scanner. The draft stays local until the onchain
 * save succeeds — the CTA is honest about GATE 2.
 */
export function PolicyScreen() {
  const trackColor = cssColorToRgba(String(useCSSVariable('--color-muted') ?? ''))
  const mutedColor = cssColorToRgba(String(useCSSVariable('--color-muted-foreground') ?? ''))
  const successColor = cssColorToRgba(String(useCSSVariable('--color-success') ?? ''))
  const cardColor = cssColorToRgba(String(useCSSVariable('--color-card') ?? ''))

  // Scanner — paste a CA, validate base58, fetch live CoinGecko data.
  const [input, setInput] = useState('')
  const [scannedMint, setScannedMint] = useState<string | null>(null)
  const [inputError, setInputError] = useState<string | null>(null)
  const risk = useTokenRisk(scannedMint)

  // Policy draft. Defaults are the recommended shield baseline; they only
  // become policy after the onchain save confirms.
  const [maxAutonomousUsd, setMaxAutonomousUsd] = useState<number>(SAVED_BASELINE.maxAutonomousUsd)
  const [minPoolLiquidityUsd, setMinPoolLiquidityUsd] = useState<number>(SAVED_BASELINE.minPoolLiquidityUsd)
  const [maxTop10HolderPct, setMaxTop10HolderPct] = useState<number>(SAVED_BASELINE.maxTop10HolderPct)
  const [blockMintable, setBlockMintable] = useState<boolean>(SAVED_BASELINE.blockMintable)
  const [blockFreezable, setBlockFreezable] = useState<boolean>(SAVED_BASELINE.blockFreezable)

  const dirty =
    maxAutonomousUsd !== SAVED_BASELINE.maxAutonomousUsd ||
    minPoolLiquidityUsd !== SAVED_BASELINE.minPoolLiquidityUsd ||
    maxTop10HolderPct !== SAVED_BASELINE.maxTop10HolderPct ||
    blockMintable !== SAVED_BASELINE.blockMintable ||
    blockFreezable !== SAVED_BASELINE.blockFreezable

  // Real save path lands with GATE 2 IDL codegen; until then this surfaces
  // the honest pending error through the mutation state (nothing is faked).
  const savePolicyMutation = useMutation({
    mutationFn: async (): Promise<never> => {
      throw new VaultClientPendingError()
    },
  })

  function scan() {
    const value = input.trim()
    if (!isValidMint(value)) {
      setInputError('That doesn’t look like a Solana address (32–44 base58 chars).')
      return
    }
    setInputError(null)
    setScannedMint(value)
  }

  return (
    <View className="flex-1">
      <View className="px-4 pb-1 pt-3">
        <Text className="text-2xl font-display tracking-wide text-foreground">Policy</Text>
        <Text className="mt-0.5 text-xs font-body text-muted-foreground">
          The shield rules. Saves go onchain and are immutable — only your fingerprint can co-sign past them.
        </Text>
      </View>

      {/* Scrollable content — the CTA stays pinned below (spec §5B2 sticky CTA) */}
      <ScrollView showsVerticalScrollIndicator={false} className="flex-1" contentContainerStyle={{ paddingBottom: 8 }}>
        <View className="px-4">
          {/* Scanner */}
          <Card className="mb-3">
            <View className="mb-2 flex-row items-center gap-2">
              <Share2 size={15} color={mutedColor} aria-hidden />
              <Text className="text-xs uppercase tracking-widest text-muted-foreground">CoinGecko risk scanner</Text>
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
                className="flex-1 rounded-lg border border-border bg-input px-3 py-2 font-mono text-xs text-foreground"
                accessibilityLabel="Token contract address"
              />
              <Button label="Scan" size="sm" onPress={() => void scan()} />
            </View>
            {inputError ? <Text className="mt-1.5 text-xs font-body text-danger">{inputError}</Text> : null}

            {scannedMint ? (
              <TokenIntelCard
                mint={scannedMint}
                report={risk.report}
                ohlcv={risk.ohlcv}
                isLoading={risk.isLoading}
                error={risk.error}
                onRetry={risk.refetch}
                className="mt-3"
              />
            ) : (
              <Text className="mt-2 text-xs font-body text-muted-foreground">
                Paste any Solana CA to see live CoinGecko security data before you touch it.
              </Text>
            )}
          </Card>

          {/* Policy controls */}
          <Card className="mb-3">
            <View className="mb-3 flex-row items-center gap-2">
              <ShieldCheck size={15} color={successColor} aria-hidden />
              <Text className="text-xs uppercase tracking-widest text-muted-foreground">Autonomous guardrails</Text>
            </View>

            <PolicySliderRow
              label="Max autonomous per hour"
              value={maxAutonomousUsd}
              format={(v) => `$${v}`}
              min={0}
              max={500}
              step={5}
              onChange={setMaxAutonomousUsd}
            />
            <PolicySliderRow
              label="Min pool liquidity"
              value={minPoolLiquidityUsd}
              format={(v) => `$${v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}K` : v}`}
              min={0}
              max={100_000}
              step={1_000}
              onChange={setMinPoolLiquidityUsd}
            />
            <PolicySliderRow
              label="Max top-10 holders"
              value={maxTop10HolderPct}
              format={(v) => `${v}%`}
              min={5}
              max={100}
              step={5}
              onChange={setMaxTop10HolderPct}
            />

            <View className="mt-2 gap-2">
              <PolicyToggleRow
                label="Block mintable tokens"
                description="Mint authority still active — supply can be printed"
                value={blockMintable}
                onChange={setBlockMintable}
                trackColor={{ false: trackColor, true: successColor }}
                thumbColor={cardColor}
              />
              <PolicyToggleRow
                label="Block freezable tokens"
                description="Freeze authority still active — funds can be frozen"
                value={blockFreezable}
                onChange={setBlockFreezable}
                trackColor={{ false: trackColor, true: successColor }}
                thumbColor={cardColor}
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

      {/* Sticky save CTA — activates only when dirty */}
      <View className="border-t border-border bg-background px-4 pb-3 pt-2">
        <Button
          label={savePolicyMutation.isPending ? 'Saving policy onchain…' : 'Save Policy Onchain'}
          icon={<Save size={16} color={mutedColor} aria-hidden />}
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
        <Text className="text-xs uppercase tracking-widest text-muted-foreground">{label}</Text>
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
  trackColor: { false: string; true: string }
  thumbColor: string
}

function PolicyToggleRow({ label, description, value, onChange, trackColor, thumbColor }: PolicyToggleRowProps) {
  return (
    <View className="flex-row items-center justify-between gap-3 rounded-lg border border-border bg-muted p-3">
      <View className="flex-1">
        <Text className="text-sm font-body text-foreground">{label}</Text>
        <Text className="text-xs font-body text-muted-foreground">{description}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={(next) => {
          void haptics.light()
          onChange(next)
        }}
        trackColor={trackColor}
        thumbTintColor={thumbColor}
        accessibilityLabel={label}
      />
    </View>
  )
}
