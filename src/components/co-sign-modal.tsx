import { openURL } from 'expo-linking'
import { ArrowRight, ExternalLink, Fingerprint, ShieldAlert, ShieldX } from 'lucide-react-native'
import { useEffect, useMemo, useState } from 'react'
import { Modal, Pressable, ScrollView, Text, View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { base58Decode } from '../utils/bytes'
import { RiskBadge } from './risk-badge'
import { Attribution } from './ui/attribution'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { FormattedNumber } from './ui/formatted-number'
import { ErrorState } from './ui/states'
import { SHEET_SPRING, TABULAR_NUMS } from '../theme/tokens'
import { useNetwork } from '../features/network/use-network'
import type { CoSignChallenge } from '../api/types'
import { cn } from '../utils/cn'
import { cssColorToRgba } from '../utils/css-color'
import { formatCountdown, truncateAddress } from '../utils/format'
import { useMintDecimals } from '../features/vault/use-mint-decimals'

/**
 * The agent marks a preflight-blocked attempt with an all-0x01 placeholder
 * signature (the tx never landed, so it has no real signature). Detecting it
 * keeps the modal honest: no dead Explorer links.
 */
export function isPreflightPlaceholderSig(sig: string): boolean {
  try {
    const bytes = base58Decode(sig)
    return bytes.length === 64 && bytes.every((b) => b === 1)
  } catch {
    return false
  }
}

export interface CoSignModalProps {
  challenge: CoSignChallenge
  approvePhase: 'idle' | 'signing' | 'submitting'
  approveError: Error | null
  onApprove: () => void
  onReject: () => void
  onDismiss: () => void
  /** Optional vault cap snapshot to surface exact cap-exceeded reason. */
  vaultCaps?: {
    hardCapQuotePerHour: bigint
    spentInWindowQuote: bigint
    maxAutonomousUsdPerHourE6: bigint
  }
  /** Optional override; defaults to the cluster-aware Explorer URL. */
  explorerBase?: string
}

/**
 * High-drama biometric firewall intercept modal:
 *   1. Top threat banner ("FIREWALL INTERCEPTED BOT TRADE" + exact rules tripped)
 *   2. Tabular swap diff line (1.00 USDC -> ~787,000 TOKEN) + failed Explorer proof
 *   3. Shrinking live expiry countdown bar
 *   4. Prominent Fingerprint Secp256r1 co-sign CTA vs Block & Kill Retry
 */
export function CoSignModal({
  challenge,
  approvePhase,
  approveError,
  onApprove,
  onReject,
  onDismiss,
  vaultCaps,
  explorerBase,
}: CoSignModalProps) {
  const { getExplorerUrl } = useNetwork()
  const hardwareTextColor = cssColorToRgba(String(useCSSVariable('--color-primary-foreground') ?? '#090b0e'))
  const hardwareColor = cssColorToRgba(String(useCSSVariable('--color-hardware') ?? '#22d3ee'))
  const dangerColor = cssColorToRgba(String(useCSSVariable('--color-danger') ?? '#f87171'))
  const primaryColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? '#60a5fa'))
  const trackColor = cssColorToRgba(String(useCSSVariable('--color-secondary') ?? '#1b2029'))

  const quoteDecimals = useMintDecimals(challenge.quoteMint)
  const targetDecimals = useMintDecimals(challenge.targetMint)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])

  const slide = useSharedValue(64)
  const backdrop = useSharedValue(0)
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    if (reduceMotion) {
      slide.value = 0
      backdrop.value = 1
      return
    }
    slide.value = withSpring(0, SHEET_SPRING)
    backdrop.value = withTiming(1, { duration: 180 })
  }, [slide, backdrop, reduceMotion])

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: slide.value }] }))
  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdrop.value }))

  const amountInHuman = useMemo(() => {
    const dec = quoteDecimals.data ?? 6
    return Number(challenge.amountInRaw) / 10 ** dec
  }, [quoteDecimals.data, challenge.amountInRaw])

  const minOutHuman = useMemo(() => {
    if (targetDecimals.data == null) return null
    return Number(challenge.minOutRaw) / 10 ** targetDecimals.data
  }, [targetDecimals.data, challenge.minOutRaw])

  const secondsLeft = Math.max(0, Math.round((challenge.expiresAtTs * 1000 - now) / 1000))
  const totalWindowSecs = useMemo(() => {
    const createdSec = Math.floor(new Date(challenge.createdAt).getTime() / 1000)
    const span = Number.isFinite(createdSec) ? challenge.expiresAtTs - createdSec : 60
    return Math.max(30, span)
  }, [challenge.expiresAtTs, challenge.createdAt])
  const progressPct = Math.max(0, Math.min(100, Math.round((secondsLeft / totalWindowSecs) * 100)))

  const countdown = formatCountdown(challenge.expiresAtTs * 1000, now)
  const urgent = secondsLeft <= 10
  const busy = approvePhase !== 'idle'
  const expired = secondsLeft <= 0

  const flags = challenge.riskReport.flags
  const symbol = challenge.targetSymbol ?? challenge.riskReport.symbol ?? 'TOKEN'

  const trippedSummary = useMemo(() => {
    const parts: string[] = []
    if (flags.honeypot) parts.push('Honeypot')
    if (flags.mintable) parts.push('Mintable')
    if (flags.freezable) parts.push('Freezable')
    if (challenge.riskReport.top10Bps >= 7_000) {
      parts.push(`Top-10 ${(challenge.riskReport.top10Bps / 100).toFixed(1)}%`)
    }
    if (challenge.riskReport.poolLiquidityUsd < 10_000) {
      parts.push(`Liquidity $${Math.round(challenge.riskReport.poolLiquidityUsd)}`)
    }
    if (vaultCaps) {
      try {
        const amt = BigInt(challenge.amountInRaw)
        if (vaultCaps.spentInWindowQuote + amt > vaultCaps.hardCapQuotePerHour) {
          parts.push('Hourly Hard Cap Exceeded')
        } else if (challenge.estimatedUsd > Number(vaultCaps.maxAutonomousUsdPerHourE6) / 1e6) {
          parts.push('Over Autonomous USD Cap')
        }
      } catch {
        // Ignore malformed raw string
      }
    }
    return parts.length > 0 ? parts.join(' · ') : 'Hard Cap or Policy Threshold Exceeded'
  }, [flags, challenge.riskReport, challenge.amountInRaw, challenge.estimatedUsd, vaultCaps])

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={onDismiss}>
      <View className="flex-1 justify-end">
        <Animated.View
          style={[
            backdropStyle,
            { backgroundColor: cssColorToRgba(String(useCSSVariable('--color-background') ?? '#090b0e'), 0.9) },
          ]}
          className="absolute inset-0"
        >
          <Pressable accessibilityLabel="Dismiss overlay" onPress={onDismiss} className="flex-1" />
        </Animated.View>

        <Animated.View
          style={sheetStyle}
          className="max-h-[90%] rounded-t-2xl border-t border-hardware/45 bg-card px-4 pb-6 pt-4"
          accessibilityLiveRegion="assertive"
          accessibilityLabel="Hardware approval required for an intercepted bot trade"
        >
          {/* (1) Top Threat Banner */}
          <View className="mb-3 rounded-xl border border-danger/40 bg-danger/12 p-3">
            <View className="flex-row items-center gap-2">
              <ShieldAlert size={16} color={dangerColor} aria-hidden />
              <Text className="flex-1 text-xs font-bold uppercase tracking-wider text-danger">
                Firewall Intercepted Bot Trade
              </Text>
            </View>
            <Text className="mt-1 text-xs font-medium text-foreground">{trippedSummary}</Text>
          </View>

          <ScrollView style={{ flexGrow: 1, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            {/* (2) Swap Diff Line + Failed Onchain Proof */}
            <View className="rounded-xl border border-border bg-muted p-3.5">
              <Text className="mb-1.5 text-[11px] font-medium text-muted-foreground">Intercepted swap intent</Text>
              <View className="flex-row flex-wrap items-center gap-2">
                <Text
                  className="font-mono text-xl font-medium text-foreground"
                  style={{ fontVariant: [...TABULAR_NUMS] }}
                >
                  {amountInHuman.toFixed(2)} USDC
                </Text>
                <ArrowRight size={16} color={hardwareColor} aria-hidden />
                {minOutHuman != null ? (
                  <View className="flex-row items-baseline gap-1">
                    <Text className="font-mono text-sm text-muted-foreground">~</Text>
                    <FormattedNumber value={minOutHuman} type="token_amount" context="compact" className="text-xl" />
                    <Text className="font-mono text-sm uppercase text-foreground">{symbol}</Text>
                  </View>
                ) : (
                  <Text className="font-mono text-xl uppercase text-foreground">{symbol}</Text>
                )}
              </View>

              {isPreflightPlaceholderSig(challenge.failedTxSig) ? (
                <View className="mt-2.5 flex-row items-center gap-1.5 border-t border-border/60 pt-2">
                  <ShieldX size={13} color={dangerColor} aria-hidden />
                  <Text className="shrink font-mono text-xs text-danger" numberOfLines={1}>
                    Blocked in preflight · 0 lamports spent
                  </Text>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open the failed transaction in Solana Explorer"
                  onPress={() => void openURL(explorerBase ?? getExplorerUrl(`tx/${challenge.failedTxSig}`))}
                  className="mt-2 flex-row items-center justify-between border-t border-border/60 pt-2 active:opacity-70"
                >
                  <View className="flex-row items-center gap-1.5">
                    <ShieldX size={13} color={dangerColor} aria-hidden />
                    <Text className="font-mono text-xs text-danger" numberOfLines={1}>
                      Reverted tx {truncateAddress(challenge.failedTxSig, 6)}
                    </Text>
                  </View>
                  <ExternalLink size={12} color={dangerColor} aria-hidden />
                </Pressable>
              )}
            </View>

            {/* (3) CoinGecko Red Flags */}
            <View className="mt-3 rounded-xl border border-border bg-muted p-3">
              <Text className="mb-2 text-[11px] font-medium text-muted-foreground">CoinGecko security breakdown</Text>
              <View className="flex-row flex-wrap gap-1.5">
                <RiskBadge kind="level" level={challenge.riskReport.level} />
                {flags.mintable ? <RiskBadge kind="mint" active /> : null}
                {flags.freezable ? <RiskBadge kind="freeze" active /> : null}
                {flags.honeypot ? <RiskBadge kind="honeypot" active /> : null}
                <Badge
                  severity={challenge.riskReport.top10Bps > 4_000 ? 'blocked' : 'warning'}
                  label={`Top-10 ${(challenge.riskReport.top10Bps / 100).toFixed(1)}%`}
                />
                <Badge severity="warning" label={`Liquidity $${Math.round(challenge.riskReport.poolLiquidityUsd)}`} />
              </View>
              <Attribution className="mt-1 pb-0" />
            </View>

            {/* (4) Live Countdown Progress Bar */}
            <View className="mt-3 rounded-xl border border-border bg-muted p-3">
              <View className="mb-2 flex-row items-baseline justify-between">
                <Text className="text-[11px] font-medium text-muted-foreground">Attestation window</Text>
                <Text
                  className={cn('font-mono text-xl', urgent ? 'text-danger' : 'text-foreground')}
                  style={{ fontVariant: [...TABULAR_NUMS] }}
                  accessibilityLabel={`${secondsLeft} seconds remaining`}
                >
                  {countdown}
                </Text>
              </View>
              <View className="h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: trackColor }}>
                <View
                  className="h-full rounded-full"
                  style={{
                    width: `${progressPct}%`,
                    backgroundColor: urgent ? dangerColor : primaryColor,
                  }}
                />
              </View>
            </View>

            {approveError ? <ErrorState error={approveError} onRetry={onApprove} className="mt-3" /> : null}
          </ScrollView>

          {/* (5) Biometric Decision */}
          <View className="mt-3 gap-2">
            <Button
              variant="hardware"
              size="lg"
              icon={<Fingerprint size={18} color={hardwareTextColor} aria-hidden />}
              label={
                expired
                  ? 'Request expired'
                  : approvePhase === 'signing'
                    ? 'Unlocking hardware chip…'
                    : approvePhase === 'submitting'
                      ? 'Submitting co-signature…'
                      : 'Approve with Fingerprint (Secp256r1)'
              }
              loading={busy}
              disabled={expired || busy}
              onPress={onApprove}
              accessibilityHint="Biometric-gated P-256 signature over the 128-byte intent"
            />
            <Button variant="secondary" size="lg" label="Block & Kill Retry" onPress={onReject} />
          </View>
          <Text className="mt-2 text-center text-xs font-body text-muted-foreground">
            Blocking marks the request REJECTED and halts the agent’s retry loop.
          </Text>
        </Animated.View>
      </View>
    </Modal>
  )
}
