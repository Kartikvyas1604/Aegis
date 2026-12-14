/**
 * iOS build of the wallet contract. `@solana-mobile/mobile-wallet-adapter-protocol`
 * only ships an Android native module (`android/`, no `ios/`) while its JS calls
 * `TurboModuleRegistry.getEnforcing('SolanaMobileWalletAdapter')` at import time —
 * so importing the kit on iOS aborts the JS bundle. MWA is Android-only at runtime
 * (AGENTS.md rule 1: NATIVE ANDROID ONLY), so this platform file provides:
 *
 *  - the REAL pure-JS cluster factories (from @wallet-ui/core, no native deps)
 *  - a wallet hook whose wallet actions throw an honest platform error when
 *    actually used (never at import), so data hooks stay account-gated and
 *    the app renders normally with real RPC-driven states.
 *
 * Type-only imports below are erased at bundle time — the iOS bundle contains
 * zero references to the MWA native module.
 */
import type * as RealMwa from '@wallet-ui/react-native-kit'
import type { AppIdentity } from '@solana-mobile/mobile-wallet-adapter-protocol'
import type { ReactNode } from 'react'
import { createSolanaDevnet, createSolanaLocalnet, type SolanaCluster, type SolanaClusterId } from '@wallet-ui/core'

export type { AppIdentity, SolanaCluster, SolanaClusterId }

export { createSolanaDevnet, createSolanaLocalnet }

const WALLET_UNAVAILABLE =
  'Mobile Wallet Adapter has no iOS runtime (AGENTS.md rule 1: native Android only). Run AEGIS on Android or an Android emulator with the Fake Wallet.'

type UseMobileWallet = typeof RealMwa.useMobileWallet

/**
 * Renders children without an MWA session. Wallet-dependent features surface
 * their real states (account-gated queries never fire; connect actions fail
 * with the platform explanation above).
 */
export function MobileWalletProvider({ children }: { cluster?: unknown; identity?: AppIdentity; children: ReactNode }) {
  return children
}

/** App identity URI for MWA verification — derived from the proxy URL, same
 * as the Android contract (pure JS, safe on iOS). */
export const appIdentityUri = process.env.EXPO_PUBLIC_PROXY_URL

export function useMobileWallet(..._args: Parameters<UseMobileWallet>): ReturnType<UseMobileWallet> {  // Sync-contract APIs throw synchronously; async-contract APIs reject —
  // callers `.catch()` them, so a sync throw here would escape as an uncaught
  // error inside press handlers.
  const unavailable = (): never => {
    throw new Error(WALLET_UNAVAILABLE)
  }
  const rejectAsync = () => Promise.reject(new Error(WALLET_UNAVAILABLE))
  return {
    account: undefined,
    accounts: null,
    connect: rejectAsync,
    connectAnd: rejectAsync,
    deauthorizeSession: rejectAsync,
    disconnect: () => Promise.resolve(),
    getTransactionSigner: unavailable,
    sendTransaction: rejectAsync,
    sendTransactions: rejectAsync,
    signAndSendTransaction: rejectAsync,
    signAndSendTransactions: rejectAsync,
    signIn: rejectAsync,
    signMessage: rejectAsync,
    signMessages: rejectAsync,
    signTransaction: rejectAsync,
    signTransactions: rejectAsync,
    chain: 'solana:devnet',
    identity: { name: 'aegis' },
    client: undefined,
    store: undefined,
  } as unknown as ReturnType<UseMobileWallet>
}
