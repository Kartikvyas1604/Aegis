/**
 * Mobile Wallet Adapter binding — the platform contract for wallet access.
 *
 * On Android this re-exports the real @wallet-ui/react-native-kit (MWA
 * TurboModule + Seeker Connect). On iOS, `mwa.ios.ts` replaces this module:
 * MWA ships an Android-only native module (AGENTS.md rule 1: native Android
 * only), so the iOS bundle must not import it at module-load time.
 *
 * Import wallet access ONLY through this module — never import the kit
 * directly from feature code.
 */
export * from '@wallet-ui/react-native-kit'

/**
 * App identity presented in the wallet's connect sheet (MWA AppIdentity:
 * { uri?, icon?, name? }). The uri is what wallets verify/display as the
 * app's origin — a real, fetchable URL kills the "identity could not be
 * verified" placeholder warning in Phantom.
 */
export const appIdentityUri = process.env.EXPO_PUBLIC_PROXY_URL
