import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useWallet } from '../wallet/use-wallet'
import { findAtaAddress } from '../../solana/precompile'
import { findVaultPda, getQuoteMint } from './vault-addresses'
import {
  getDepositQuoteInstruction,
  getFaucetAirdropInstruction,
  getInitializeVaultInstruction,
  getSetPolicyInstruction,
} from '@project/anchor'
import {
  appendTransactionMessageInstruction,
  createNoopSigner,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Instruction,
} from '@solana/kit'

/**
 * Vault program mutations (GATE 2 wired): builds real aegis_vault
 * instructions from the generated Codama client, compiles the transaction
 * and hands it to MWA — the owner wallet signs as fee payer.
 */

export class VaultClientPendingError extends Error {
  constructor() {
    super('AegisVault program client is not configured — set EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID.')
    this.name = 'VaultClientPendingError'
  }
}

/**
 * The wallet-ui kit's `signAndSendTransactions` takes compiled transactions
 * ({ messageBytes, signatures }) — MWA fills the wallet signature.
 */
type MobileWallet = {
  signAndSendTransactions: (
    transaction: { messageBytes: Uint8Array; signatures: Record<string, Uint8Array> }[],
    minContextSlot?: number,
  ) => Promise<string[]>
}

function getRpcUrl(): string {
  return process.env.EXPO_PUBLIC_SOLANA_RPC ?? 'https://api.devnet.solana.com'
}

async function buildAndSend(
  wallet: MobileWallet,
  ownerAddress: string,
  instructions: Instruction[],
): Promise<string> {
  const rpc = createSolanaRpc(getRpcUrl())
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send()
  let message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(createNoopSigner(ownerAddress as never), m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
  ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
  for (const ix of instructions) {
    message = appendTransactionMessageInstruction(ix, message) as typeof message
  }
  // Nobody signs locally — MWA adds the wallet's fee-payer signature on the
  // device (the vault PDA signs inside the program for its own transfers).
  const compiled = await partiallySignTransactionMessageWithSigners(message as never)
  const wire = new Uint8Array(Buffer.from(getBase64EncodedWireTransaction(compiled), 'base64'))
  const [signature] = await wallet.signAndSendTransactions([
    { messageBytes: wire, signatures: {} },
  ])
  return signature
}

export function useVaultProgram() {
  const wallet = useWallet()
  const queryClient = useQueryClient()
  const invalidate = (): void => void queryClient.invalidateQueries({ queryKey: ['vault'] })

  const mobileWallet = wallet as unknown as MobileWallet

  const initializeMutation = useMutation({
    mutationFn: async (input?: {
      hardwarePubkeyHex: string
      attestationOracle: string
      hardCapQuotePerHour: bigint
      maxAutonomousUsdPerHourE6: bigint
      minPoolLiquidityUsdE6: bigint
      maxTop10HolderBps: number
      blockMintable: boolean
      blockFreezable: boolean
    }): Promise<string> => {
      if (!wallet.address) throw new Error('Wallet not connected')
      if (!input) throw new Error('Vault initialization requires the hardware key + policy')
      const quoteMint = getQuoteMint()
      if (!quoteMint) throw new Error('EXPO_PUBLIC_QUOTE_MINT is not set — the devnet quote mint is required.')

      const [vaultPda] = await findVaultPda(wallet.address as never)
      const vaultQuoteAta = (await findAtaAddress(vaultPda as string, quoteMint.toString()))[0]

      const initialize = getInitializeVaultInstruction({
        owner: createNoopSigner(wallet.address as never),
        vault: vaultPda as never,
        quoteMint: quoteMint as never,
        vaultQuoteAta: vaultQuoteAta as never,
        hardwarePubkey: new Uint8Array(Buffer.from(input.hardwarePubkeyHex, 'hex')),
        attestationOracle: input.attestationOracle as never,
        hardCapQuotePerHour: input.hardCapQuotePerHour,
        maxAutonomousUsdPerHourE6: input.maxAutonomousUsdPerHourE6,
        minPoolLiquidityUsdE6: input.minPoolLiquidityUsdE6,
        maxTop10HolderBps: input.maxTop10HolderBps,
        blockMintable: input.blockMintable,
        blockFreezable: input.blockFreezable,
      })
      return buildAndSend(mobileWallet, wallet.address, [initialize])
    },
    onSettled: invalidate,
  })

  const depositMutation = useMutation({
    mutationFn: async (amountRaw: bigint): Promise<string> => {
      if (!wallet.address) throw new Error('Wallet not connected')
      const quoteMint = getQuoteMint()
      if (!quoteMint) throw new Error('EXPO_PUBLIC_QUOTE_MINT is not set.')
      const [vaultPda] = await findVaultPda(wallet.address as never)
      const vaultQuoteAta = (await findAtaAddress(vaultPda as string, quoteMint.toString()))[0]
      const ownerQuoteAta = (await findAtaAddress(wallet.address, quoteMint.toString()))[0]

      const deposit = getDepositQuoteInstruction({
        owner: createNoopSigner(wallet.address as never),
        vault: vaultPda as never,
        vaultQuoteAta: vaultQuoteAta as never,
        ownerQuoteAta: ownerQuoteAta as never,
        amount: amountRaw,
      })
      return buildAndSend(mobileWallet, wallet.address, [deposit])
    },
    onSettled: invalidate,
  })

  /**
   * Funds the owner's quote ATA from the capped devnet faucet (permissionless,
   * real AMM instruction — creates the ATA via init_if_needed). This is what
   * makes the deposit step work for a fresh wallet with no tokens.
   */
  const fundDemoTokensMutation = useMutation({
    mutationFn: async (amountRaw: bigint): Promise<string> => {
      if (!wallet.address) throw new Error('Wallet not connected')
      const quoteMint = getQuoteMint()
      if (!quoteMint) throw new Error('EXPO_PUBLIC_QUOTE_MINT is not set.')
      const ammProgramId = process.env.EXPO_PUBLIC_AMM_PROGRAM_ID
      if (!ammProgramId) throw new Error('EXPO_PUBLIC_AMM_PROGRAM_ID is not set.')

      const { getProgramDerivedAddress, getUtf8Encoder } = await import('@solana/kit')
      const [faucetAuthority] = await getProgramDerivedAddress({
        programAddress: ammProgramId as never,
        seeds: [getUtf8Encoder().encode('faucet'), new Uint8Array([0])],
      })
      const ownerQuoteAta = (await findAtaAddress(wallet.address, quoteMint.toString()))[0]

      const airdrop = getFaucetAirdropInstruction({
        payer: createNoopSigner(wallet.address as never),
        faucetAuthority: faucetAuthority as never,
        mint: { address: quoteMint.toString(), role: 1 } as never,
        recipientAta: ownerQuoteAta as never,
        recipient: wallet.address as never,
        amount: amountRaw,
      })
      return buildAndSend(mobileWallet, wallet.address, [airdrop])
    },
    onSettled: invalidate,
  })

  const setPolicyMutation = useMutation({
    mutationFn: async (input: {
      maxAutonomousUsdPerHourE6: bigint
      minPoolLiquidityUsdE6: bigint
      maxTop10HolderBps: number
      blockMintable: boolean
      blockFreezable: boolean
    }): Promise<string> => {
      if (!wallet.address) throw new Error('Wallet not connected')
      const [vaultPda] = await findVaultPda(wallet.address as never)
      const setPolicy = getSetPolicyInstruction({
        owner: createNoopSigner(wallet.address as never),
        vault: vaultPda as never,
        maxAutonomousUsdPerHourE6: input.maxAutonomousUsdPerHourE6,
        minPoolLiquidityUsdE6: input.minPoolLiquidityUsdE6,
        maxTop10HolderBps: input.maxTop10HolderBps,
        blockMintable: input.blockMintable,
        blockFreezable: input.blockFreezable,
      })
      return buildAndSend(mobileWallet, wallet.address, [setPolicy])
    },
    onSettled: invalidate,
  })

  return { initializeMutation, depositMutation, setPolicyMutation, fundDemoTokensMutation }
}
