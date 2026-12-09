import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useWallet } from '../wallet/use-wallet'

/**
 * Vault program mutations. The AegisVault instruction builders are generated
 * from the IDL in GATE 2 (`npm run codama:js` after `anchor build`); until
 * then every mutation throws a REAL pending error — nothing is faked and the
 * tx-send plumbing (blockhash, MWA signer, confirmation) is already wired.
 */
export class VaultClientPendingError extends Error {
  constructor() {
    super('AegisVault program client is pending (GATE 2) — instruction builders are not generated yet.')
    this.name = 'VaultClientPendingError'
  }
}

export function useVaultProgram() {
  const { account } = useWallet()
  const queryClient = useQueryClient()

  const initializeMutation = useMutation({
    mutationFn: async (): Promise<never> => {
      if (!account) throw new Error('Wallet not connected')
      throw new VaultClientPendingError()
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['vault'] }),
  })

  const depositMutation = useMutation({
    mutationFn: async (_amountRaw: bigint): Promise<never> => {
      if (!account) throw new Error('Wallet not connected')
      throw new VaultClientPendingError()
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['vault'] }),
  })

  return { initializeMutation, depositMutation }
}
