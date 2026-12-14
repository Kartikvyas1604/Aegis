import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { useWallet } from '../features/wallet/use-wallet'
import { VaultHome } from '../features/vault/vault-home'
import { AppShell } from '../components/app-shell'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { AegisLogo } from '../components/brand/aegis-logo'

/**
 * Vault home. Unconnected wallets get a one-tap welcome (real MWA connect
 * inline, plus the full guided onboarding); connected wallets land straight
 * on the vault dashboard.
 */
export default function HomeRoute() {
  const wallet = useWallet()
  const router = useRouter()

  if (wallet.connected) {
    return (
      <AppShell>
        <VaultHome onOpenPolicy={() => router.replace('/policy')} onOpenActivity={() => router.replace('/activity')} />
      </AppShell>
    )
  }

  return (
    <AppShell>
      <Welcome />
    </AppShell>
  )
}

function Welcome() {
  const wallet = useWallet()
  const router = useRouter()
  const [connectBusy, setConnectBusy] = useState(false)

  return (
    <View className="flex-1 px-4">
      <View className="pb-2 pt-8">
        <AegisLogo markSize={38} textSize={24} />
        <Text className="mt-2 text-sm font-body text-muted-foreground">
          A hardware-enclave transaction firewall for Solana. Your vault, your rules — enforced onchain, gated by live
          CoinGecko risk data.
        </Text>
      </View>

      <Card className="mt-4">
        <Text className="text-sm font-body text-foreground">New here?</Text>
        <Text className="mt-1 text-xs font-body text-muted-foreground">
          Three steps: connect your wallet, verify your Seeker hardware, deploy your vault.
        </Text>
        <Button label="Start onboarding" className="mt-3 w-full" onPress={() => router.replace('/onboarding')} />
      </Card>

      <Card className="mt-3">
        {Platform.OS === 'ios' ? (
          <>
            <Text className="text-sm font-body text-foreground">iOS build</Text>
            <Text className="mt-1 text-xs font-body text-muted-foreground">
              Mobile Wallet Adapter is Android-only (spec rule 1). Wallet connect runs on Android or an Android emulator
              with the Fake Wallet — this iOS build renders the full UI with real RPC states.
            </Text>
          </>
        ) : (
          <>
            <Text className="text-sm font-body text-foreground">Already set up?</Text>
            <Button
              label={connectBusy ? 'Opening wallet…' : 'Connect wallet'}
              variant="secondary"
              className="mt-3 w-full"
              loading={connectBusy}
              onPress={() => {
                setConnectBusy(true)
                wallet
                  .connect()
                  .catch(() => {
                    // Cancellations are a state change, not an error.
                  })
                  .finally(() => setConnectBusy(false))
              }}
            />
          </>
        )}
      </Card>

      <Text className="mt-6 text-center text-xs font-body text-muted-foreground">
        Non-custodial · secp256r1 hardware approvals · fails closed
      </Text>
    </View>
  )
}
