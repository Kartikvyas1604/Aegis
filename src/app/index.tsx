import { LinearGradient } from 'expo-linear-gradient'
import { useRouter } from 'expo-router'
import { Fingerprint, Gauge, ShieldCheck } from 'lucide-react-native'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useCSSVariable } from 'uniwind'
import { useWallet } from '../features/wallet/use-wallet'
import { useVaultQuery } from '../features/vault/use-vault-query'
import { getVaultProgramId } from '../features/vault/vault-addresses'
import { VaultHome } from '../features/vault/vault-home'
import { AppShell } from '../components/app-shell'
import { Button } from '../components/ui/button'
import { AegisLogo } from '../components/brand/aegis-logo'
import { haptics } from '../theme/tokens'
import { cssColorToRgba } from '../utils/css-color'

/**
 * Vault home. Unconnected wallets get a single-hero Welcome screen; connected
 * wallets with no deployed vault auto-route to Onboarding; connected wallets
 * with a vault land straight on the Vault dashboard.
 */
export default function HomeRoute() {
  const wallet = useWallet()
  const router = useRouter()
  const vaultQuery = useVaultQuery()
  const routedOnConnect = useRef(false)

  const programConfigured = useMemo(() => {
    try {
      return getVaultProgramId() != null
    } catch {
      return false
    }
  }, [])

  useEffect(() => {
    if (!wallet.connected) {
      routedOnConnect.current = false
      return
    }
    if (
      programConfigured &&
      !routedOnConnect.current &&
      !vaultQuery.isPending &&
      vaultQuery.data &&
      !vaultQuery.data.exists
    ) {
      routedOnConnect.current = true
      router.replace('/onboarding')
    }
  }, [wallet.connected, programConfigured, vaultQuery.isPending, vaultQuery.data, router])

  if (wallet.connected) {
    return (
      <AppShell>
        <VaultHome onOpenPolicy={() => router.replace('/policy')} onOpenActivity={() => router.replace('/activity')} />
      </AppShell>
    )
  }

  return <Welcome />
}

const FLOW_PILLS = [
  { label: 'Agent Cap', icon: Gauge },
  { label: 'CoinGecko Guard', icon: ShieldCheck },
  { label: 'Chip Co-Sign', icon: Fingerprint },
] as const

function Welcome() {
  const wallet = useWallet()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const [connectBusy, setConnectBusy] = useState(false)

  const glowColor = cssColorToRgba(String(useCSSVariable('--color-glow') ?? '#152033'))
  const bgColor = cssColorToRgba(String(useCSSVariable('--color-background') ?? '#090b0e'))
  const primaryColor = cssColorToRgba(String(useCSSVariable('--color-primary') ?? '#60a5fa'))
  const hardwareColor = cssColorToRgba(String(useCSSVariable('--color-hardware') ?? '#22d3ee'))

  return (
    <View className="flex-1 bg-background" style={{ paddingBottom: insets.bottom }}>
      {/* Single ambient top cobalt depth glow */}
      <LinearGradient
        colors={[glowColor, bgColor]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 0.55 }}
        className="flex-1 justify-between px-6 pb-6 pt-12"
      >
        {/* Top lockup + hero copy */}
        <View>
          <AegisLogo markSize={42} textSize={26} />
          <Text className="mt-8 text-3xl font-display leading-tight tracking-tight text-foreground">
            Give your AI agent a budget. Require your fingerprint for everything else.
          </Text>
          <Text className="mt-3 text-base font-body leading-6 text-muted-foreground">
            Non-custodial hardware-enclave firewall for Solana wallets, dynamically gated by live CoinGecko Analyst
            data.
          </Text>

          {/* 3-pill flow preview */}
          <View className="mt-6 flex-row flex-wrap gap-2">
            {FLOW_PILLS.map((pill) => {
              const Icon = pill.icon
              const iconColor = pill.label === 'Chip Co-Sign' ? hardwareColor : primaryColor
              return (
                <View
                  key={pill.label}
                  className="flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5"
                >
                  <Icon size={13} color={iconColor} aria-hidden />
                  <Text className="text-xs font-medium text-foreground">{pill.label}</Text>
                </View>
              )
            })}
          </View>
        </View>

        {/* Bottom primary CTA + quiet secondary setup link */}
        <View className="border-t border-border/60 pt-5">
          {Platform.OS === 'ios' ? (
            <>
              <Button
                label="Explore UI & Onboarding"
                size="lg"
                className="w-full"
                onPress={() => router.replace('/onboarding')}
              />
              <Text className="mt-2.5 text-center text-xs font-body text-muted-foreground">
                MWA signing runs on Android / Seeker — previewing UI with live RPC & CoinGecko reads.
              </Text>
            </>
          ) : (
            <>
              <Button
                label={connectBusy ? 'Opening wallet…' : 'Connect Seeker / MWA'}
                size="lg"
                className="w-full"
                loading={connectBusy}
                onPress={() => {
                  void haptics.medium()
                  setConnectBusy(true)
                  wallet
                    .connect()
                    .then(() => {
                      void haptics.notify('success')
                    })
                    .catch(() => {
                      // Cancellations are a state change, not an error.
                    })
                    .finally(() => setConnectBusy(false))
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open guided onboarding"
                onPress={() => {
                  void haptics.light()
                  router.replace('/onboarding')
                }}
                className="mt-2 min-h-11 items-center justify-center active:opacity-70"
              >
                <Text className="text-xs font-medium text-primary">New wallet? Open guided setup</Text>
              </Pressable>
            </>
          )}

          <Text className="mt-3 text-center text-xs font-body text-muted-foreground">
            Non-custodial · secp256r1 hardware approvals · fails closed
          </Text>
        </View>
      </LinearGradient>
    </View>
  )
}
