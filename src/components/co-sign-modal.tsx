import { openURL } from 'expo-linking'
import { Fingerprint, ShieldX } from 'lucide-react-native'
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
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { FormattedNumber } from './ui/formatted-number'
import { ErrorState } from './ui/states'
import { SHEET_SPRING } from '../theme/tokens'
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
  /** Optional override; defaults to the cluster-aware Explorer URL. */
  explorerBase?: string
}

/**
 * The high-drama biometric approval overlay (spec §5B3), rendered over any
 * screen: what the bot tried (a) → why Solana blocked it (b) → live expiry
 * countdown (c) → hardware co-sign vs reject attack (d). Everything shown is
 * the real persisted challenge from the proxy — including the real failed tx.
 */
export function CoSignModal({
  challenge,
  approvePhase,
  approveError,
  onApprove,
  onReject,
  onDismiss,
  explorerBase,
}: CoSignModalProps) {
  // Cluster-aware Explorer: devnet txs need ?cluster=devnet or the link 404s
  // on the judge's browser. A custom explorerBase prop still wins.
  const { getExplorerUrl } = useNetwork()
  const hardwareColor = cssColorToRgba(String(useCSSVariable('--color-hardware') ?? ''))
  const dangerColor = cssColorToRgba(String(useCSSVariable('--color-danger') ?? ''))
  const decimals = useMintDecimals(challenge.targetMint)
  const [now, setNow] = useState(() => Date.now())

  // Live countdown tick — display-only timer for the real attestation expiry.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])

  const slide = useSharedValue(64)
  const backdrop = useSharedValue(0)
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    if (reduceMotion) {
      // Reduce motion: appear in place, no spring travel.
      slide.value = 0
      backdrop.value = 1
      return
    }
    slide.value = withSpring(0, SHEET_SPRING)
    backdrop.value = withTiming(1, { duration: 180 })
  }, [slide, backdrop, reduceMotion])

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: slide.value }] }))
  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdrop.value }))

  const amountHuman = useMemo(() => {
    if (decimals.data == null) return null
    return Number(challenge.amountInRaw) / 10 ** decimals.data
  }, [decimals.data, challenge.amountInRaw])

  const secondsLeft = Math.max(0, Math.round((challenge.expiresAtTs * 1000 - now) / 1000))
  const countdown = formatCountdown(challenge.expiresAtTs * 1000, now)
  const urgent = secondsLeft <= 10
  const busy = approvePhase !== 'idle'
  const expired = secondsLeft <= 0

  const flags = challenge.riskReport.flags

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={onDismiss}>
      <View className="flex-1 justify-end">
        <Animated.View
          style={[
            backdropStyle,
            { backgroundColor: cssColorToRgba(String(useCSSVariable('--color-background') ?? '#060606'), 0.9) },
          ]}
          className="absolute inset-0"
        >
          <Pressable accessibilityLabel="Dismiss overlay" onPress={onDismiss} className="flex-1" />
        </Animated.View>

        <Animated.View
          style={sheetStyle}
          className="max-h-[88%] rounded-t-2xl border-t border-hardware/40 bg-card px-4 pb-6 pt-4"
          accessibilityLiveRegion="assertive"
          accessibilityLabel="Hardware approval required for a blocked agent trade"
        >
          <View className="mb-3 flex-row items-center gap-2">
            <View className="h-9 w-9 items-center justify-center rounded-xl bg-hardware/14">
              <Fingerprint size={18} color={hardwareColor} aria-hidden />
            </View>
            <View className="flex-1">
              <Text className="text-lg font-display tracking-tight text-foreground">Hardware approval</Text>
              <Text className="text-xs font-body text-muted-foreground">
                An agent trade was blocked onchain. Your fingerprint can co-sign it.
              </Text>
            </View>
          </View>

          {/* Details scroll when the sheet runs out of height; decisions stay visible */}
          <ScrollView style={{ flexGrow: 1, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            {/* (a) What the bot tried — with the real failed Explorer tx */}
            <View className="rounded-xl border border-border bg-muted p-3">
              <Text className="mb-1 text-[11px] font-medium text-muted-foreground">The agent tried</Text>
              {amountHuman != null ? (
                <FormattedNumber
                  value={amountHuman}
                  type="token_amount"
                  context="detailed"
                  className="text-2xl"
                  adjustsFontSizeToFit
                />
              ) : (
                // Decimals still loading from real RPC — show placeholder, never raw units.
                <FormattedNumber value={null} type="token_amount" context="detailed" className="text-2xl" />
              )}
              <Text className="font-mono text-xs text-muted-foreground">
                {challenge.targetSymbol ?? 'TOKEN'} · ≈{' '}
                <FormattedNumber
                  value={challenge.estimatedUsd}
                  type="fiat_value"
                  context="compact"
                  className="text-xs"
                />
              </Text>
              {isPreflightPlaceholderSig(challenge.failedTxSig) ? (
                // The block happened in preflight — the tx never landed, so
                // there is no Explorer link to render. Say exactly that.
                <View className="mt-2 min-h-11 flex-row items-center gap-1">
                  <ShieldX size={13} color={dangerColor} aria-hidden />
                  <Text className="shrink font-mono text-xs text-danger" numberOfLines={1}>
                    Blocked in preflight · no tx on chain (0 lamports spent)
                  </Text>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open the failed transaction in Solana Explorer"
                  onPress={() => void openURL(explorerBase ?? getExplorerUrl(`tx/${challenge.failedTxSig}`))}
                  className="mt-2 min-h-11 flex-row items-center gap-1 active:opacity-70"
                >
                  <ShieldX size={13} color={dangerColor} aria-hidden />
                  <Text className="shrink font-mono text-xs text-danger" numberOfLines={1}>
                    Failed tx {truncateAddress(challenge.failedTxSig, 6)}
                  </Text>
                </Pressable>
              )}
            </View>

            {/* (b) Why Solana blocked it — live CoinGecko red flags */}
            <View className="mt-3 rounded-xl border border-border bg-muted p-3">
              <Text className="mb-2 text-[11px] font-medium text-muted-foreground">Why it was blocked</Text>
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
              <Text className="mt-2 text-xs font-body text-muted-foreground">Data powered by CoinGecko API</Text>
            </View>

            {/* (c) Live expiry countdown */}
            <View className="mt-3 flex-row items-baseline justify-between rounded-xl border border-border bg-muted p-3">
              <Text className="text-[11px] font-medium text-muted-foreground">Expires in</Text>
              <Text
                className={cn('font-mono text-2xl', urgent ? 'text-danger' : 'text-foreground')}
                style={{ fontVariant: ['tabular-nums'] }}
                accessibilityLabel={`${secondsLeft} seconds remaining`}
              >
                {countdown}
              </Text>
            </View>

            {approveError ? <ErrorState error={approveError} onRetry={onApprove} className="mt-3" /> : null}
          </ScrollView>

          {/* (d) Decision — always visible, outside the scroll */}
          <View className="mt-3 gap-2">
            <Button
              variant="hardware"
              size="lg"
              label={
                expired
                  ? 'Request expired'
                  : approvePhase === 'signing'
                    ? 'Unlocking hardware chip…'
                    : approvePhase === 'submitting'
                      ? 'Submitting co-signature…'
                      : 'Co-sign with hardware chip (secp256r1)'
              }
              loading={busy}
              disabled={expired || busy}
              onPress={onApprove}
              accessibilityHint="Biometric-gated P-256 signature over the 128-byte intent"
            />
            <Button variant="secondary" size="lg" label="Reject attack" onPress={onReject} />
          </View>
          <Text className="mt-2 text-center text-xs font-body text-muted-foreground">
            Rejecting marks the request REJECTED in the proxy and stops the agent&rsquo;s retry loop.
          </Text>
        </Animated.View>
      </View>
    </Modal>
  )
}
