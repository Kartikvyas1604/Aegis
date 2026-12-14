import '../global.css'

import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
} from '@expo-google-fonts/plus-jakarta-sans'
import { SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk'
import { JetBrainsMono_400Regular, JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Slot } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { View } from 'react-native'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { AppIdentity, appIdentityUri, createSolanaDevnet, createSolanaLocalnet, MobileWalletProvider } from '../solana/mwa'
import { CoSignHost } from '../components/cosign-host'
import { NetworkProvider } from '../features/network/network-provider'

// Localnet: run `npx solana-mobile@latest localnet` to start it and forward it to the device.
const networks = [createSolanaDevnet(), createSolanaLocalnet({ url: 'http://localhost:8899' })]
export const identity: AppIdentity = {
  name: 'AEGIS',
  // Real, fetchable origin — wallets display it and verify the app identity.
  // MWA spec: `uri` is absolute, but `icon` must be a RELATIVE path the wallet
  // resolves against `uri` (absolute icon URIs are rejected with -32602).
  ...(appIdentityUri ? { uri: appIdentityUri, icon: '/identity-icon.png' } : {}),
}
const queryClient = new QueryClient()

/**
 * Root safe-area chrome: Android 15+ enforces edge-to-edge, so content draws
 * under the status bar unless the top inset is applied once, here — every
 * screen then clears the notification bar automatically.
 */
function SafeAreaChrome({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <StatusBar style="auto" />
      {children}
      {/* Biometric co-sign overlay — pops over any screen */}
      <CoSignHost />
    </View>
  )
}

export default function Layout() {
  // Brand fonts (Space Grotesk display + Plus Jakarta Sans UI + JetBrains Mono
  // data) are bundled in the APK via @expo-google-fonts — zero runtime fetch.
  const [fontsLoaded] = useFonts({
    SpaceGrotesk_600SemiBold,
    SpaceGrotesk_700Bold,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
  })

  if (!fontsLoaded) {
    return null
  }

  return (
    <QueryClientProvider client={queryClient}>
      <NetworkProvider
        networks={networks}
        render={({ selectedNetwork }) => (
          <MobileWalletProvider cluster={selectedNetwork} identity={identity}>
            <SafeAreaProvider>
              <SafeAreaChrome>
                <Slot />
              </SafeAreaChrome>
            </SafeAreaProvider>
          </MobileWalletProvider>
        )}
      />
    </QueryClientProvider>
  )
}
