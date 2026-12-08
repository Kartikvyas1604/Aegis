import '../global.css'

import { CaesarDressing_400Regular } from '@expo-google-fonts/caesar-dressing'
import { XanhMono_400Regular, XanhMono_400Regular_Italic } from '@expo-google-fonts/xanh-mono'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Slot } from 'expo-router'
import {
  AppIdentity,
  createSolanaDevnet,
  createSolanaLocalnet,
  MobileWalletProvider,
} from '../../node_modules/@wallet-ui/react-native-kit/dist/types'
import { NetworkProvider } from '../features/network/network-provider'

// Localnet: run `npx solana-mobile@latest localnet` to start it and forward it to the device.
const networks = [createSolanaDevnet(), createSolanaLocalnet({ url: 'http://localhost:8899' })]
export const identity: AppIdentity = { name: 'aegis' }
const queryClient = new QueryClient()

export default function Layout() {
  // Brand fonts (Caesar Dressing display + Xanh Mono body) are bundled in the
  // APK via @expo-google-fonts — no runtime fetch, no FOUT.
  const [fontsLoaded] = useFonts({
    CaesarDressing_400Regular,
    XanhMono_400Regular,
    XanhMono_400Regular_Italic,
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
            <Slot />
          </MobileWalletProvider>
        )}
      />
    </QueryClientProvider>
  )
}
