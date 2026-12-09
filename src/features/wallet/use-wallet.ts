import { useMobileWallet } from '@wallet-ui/react-native-kit'

/**
 * Thin AEGIS wrapper over the wallet-ui kit hook — connected state as a plain
 * boolean and the owner address as a base58 string, so feature code never
 * re-derives both.
 */
export function useWallet() {
  const wallet = useMobileWallet()
  const account = wallet.account
  return {
    ...wallet,
    account,
    address: account ? account.address.toString() : null,
    connected: account != null,
  }
}
