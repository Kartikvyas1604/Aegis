import '../global.css'

import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter'
import { JetBrainsMono_400Regular, JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Slot } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { View } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { AppIdentity, createSolanaDevnet, createSolanaLocalnet, MobileWalletProvider } from '../solana/mwa'
import { CoSignHost } from '../components/cosign-host'
import { NetworkProvider } from '../features/network/network-provider'

// Localnet: run `npx solana-mobile@latest localnet` to start it and forward it to the device.
const networks = [createSolanaDevnet(), createSolanaLocalnet({ url: 'http://localhost:8899' })]
export const identity: AppIdentity = { name: 'aegis' }
const queryClient = new QueryClient()

export default function Layout() {
  // Brand fonts (Inter UI + JetBrains Mono data) are bundled in the APK via
  // @expo-google-fonts — no runtime fetch, no FOUT.
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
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
              <View className="flex-1 bg-background">
                {/* Follows the system theme so both Ember Slate modes render right */}
                <StatusBar style="auto" />
                <Slot />
                {/* Biometric co-sign overlay — pops over any screen */}
                <CoSignHost />
              </View>
            </SafeAreaProvider>
          </MobileWalletProvider>
        )}
      />
    </QueryClientProvider>
  )
}
