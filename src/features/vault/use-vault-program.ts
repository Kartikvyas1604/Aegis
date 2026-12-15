import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWallet } from '../wallet/use-wallet'
import { buildCreateAtaInstruction, findAtaAddress } from '../../solana/precompile'
import { findVaultPda, getQuoteMint } from './vault-addresses'
import {
  getDepositQuoteInstruction,
  getFaucetAirdropInstruction,
  getInitializeVaultInstruction,
  getSetPolicyInstruction,
  getWithdrawQuoteInstruction,
} from '@project/anchor'
import {
  appendTransactionMessageInstruction,
  createSolanaRpc,
  createTransactionMessage,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  type Instruction,
  type Rpc,
  type SolanaRpcApi,
} from '@solana/kit'

/**
 * Vault program mutations (GATE 2 wired): builds real aegis_vault
 * instructions from the generated Codama client and signs + sends through
 * MWA via the wallet-ui kit's **TransactionSendingSigner** — the wallet
 * authorizes, signs and broadcasts; the vault PDA signs inside the program.
 */

export class VaultClientPendingError extends Error {
  constructor() {
    super('AegisVault program client is not configured — set EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID.')
    this.name = 'VaultClientPendingError'
  }
}

export interface InitializeVaultInput {
  hardwarePubkeyHex: string
  attestationOracle: string
  hardCapQuotePerHour: bigint
  maxAutonomousUsdPerHourE6: bigint
  minPoolLiquidityUsdE6: bigint
  maxTop10HolderBps: number
  blockMintable: boolean
  blockFreezable: boolean
}

interface WalletUiKit {
  getTransactionSigner: (address: string, minContextSlot?: number) => never
  client?: { rpc?: unknown }
}

function getRpcUrl(): string {
  return process.env.EXPO_PUBLIC_SOLANA_RPC ?? 'https://api.devnet.solana.com'
}

function getVaultRpc(wallet: WalletUiKit): Rpc<SolanaRpcApi> {
  if (wallet.client?.rpc) return wallet.client.rpc as Rpc<SolanaRpcApi>
  return createSolanaRpc(getRpcUrl()) as Rpc<SolanaRpcApi>
}

async function buildAndSend(
  wallet: WalletUiKit,
  ownerAddress: string,
  buildInstructions: (walletSigner: never) => Instruction[] | Promise<Instruction[]>,
): Promise<string> {
  const rpc = getVaultRpc(wallet)
  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await rpc.getLatestBlockhash().send()
  // The wallet-ui kit's sending signer: kit hands the compiled payload to
  // MWA (authorize → sign → send) — no wire encoding on our side.
  const walletSigner = wallet.getTransactionSigner(ownerAddress, Number(minContextSlot))
  const instructions = await buildInstructions(walletSigner)
  let message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(walletSigner, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
  ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
  for (const ix of instructions) {
    message = appendTransactionMessageInstruction(ix, message) as typeof message
  }
  const signatureBytes = await signAndSendTransactionMessageWithSigners(message as never)
  // SignatureBytes (64B) -> base58 signature string (Explorer-link format).
  const { base58Encode } = await import('../../utils/bytes')
  return base58Encode(signatureBytes)
}

async function buildFaucetAirdropIx(
  walletSigner: never,
  ownerAddress: string,
  quoteMint: string,
  amountRaw: bigint,
): Promise<Instruction> {
  const ammProgramId = process.env.EXPO_PUBLIC_AMM_PROGRAM_ID
  if (!ammProgramId) throw new Error('EXPO_PUBLIC_AMM_PROGRAM_ID is not set.')
  const { getProgramDerivedAddress, getUtf8Encoder } = await import('@solana/kit')
  const [faucetAuthority] = await getProgramDerivedAddress({
    programAddress: ammProgramId as never,
    seeds: [getUtf8Encoder().encode('faucet'), new Uint8Array([0])],
  })
  const ownerQuoteAta = (await findAtaAddress(ownerAddress, quoteMint))[0]
  return getFaucetAirdropInstruction({
    payer: walletSigner,
    faucetAuthority: faucetAuthority as never,
    mint: { address: quoteMint, role: 1 } as never,
    recipientAta: ownerQuoteAta as never,
    recipient: ownerAddress as never,
    amount: amountRaw,
  })
}

/** Reads the owner's quote SPL token balance in raw units (0n when no ATA exists). */
export function useOwnerQuoteBalance() {
  const { address: owner, client } = useWallet()
  const quoteMint = (() => {
    try {
      return getQuoteMint()
    } catch {
      return null
    }
  })()

  return useQuery({
    enabled: owner != null && quoteMint != null,
    queryKey: ['owner-quote-balance', owner, quoteMint?.toString() ?? null],
    staleTime: 10_000,
    queryFn: async (): Promise<bigint> => {
      if (!owner || !quoteMint) return 0n
      const tokenAccounts = await (client.rpc as Rpc<SolanaRpcApi>)
        .getTokenAccountsByOwner(owner as never, { mint: quoteMint as never }, { encoding: 'jsonParsed' })
        .send()
      let total = 0n
      for (const account of tokenAccounts.value) {
        const parsed = account.account.data.parsed
        if (parsed && typeof parsed === 'object' && 'info' in parsed) {
          const info = (parsed as { info?: { tokenAmount?: { amount?: string } } }).info
          const amount = info?.tokenAmount?.amount
          if (amount) total += BigInt(amount)
        }
      }
      return total
    },
  })
}

export function useVaultProgram() {
  const wallet = useWallet()
  const queryClient = useQueryClient()
  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['vault'] })
    void queryClient.invalidateQueries({ queryKey: ['vault-summary'] })
    void queryClient.invalidateQueries({ queryKey: ['owner-quote-balance'] })
    void queryClient.invalidateQueries({ queryKey: ['balance'] })
  }

  const mobileWallet = wallet as unknown as WalletUiKit

  const initializeMutation = useMutation({
    mutationFn: async (input?: InitializeVaultInput): Promise<string> => {
      const ownerAddress = wallet.address
      if (!ownerAddress) throw new Error('Wallet not connected')
      if (!input) throw new Error('Vault initialization requires the hardware key + policy')
      const quoteMint = getQuoteMint()
      if (!quoteMint) throw new Error('EXPO_PUBLIC_QUOTE_MINT is not set — the devnet quote mint is required.')

      const [vaultPda] = await findVaultPda(ownerAddress as never)
      const vaultQuoteAta = (await findAtaAddress(vaultPda as string, quoteMint.toString()))[0]

      return buildAndSend(mobileWallet, ownerAddress, (walletSigner) => [
        getInitializeVaultInstruction({
          owner: walletSigner,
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
        }),
      ])
    },
    onSettled: invalidate,
  })

  const depositMutation = useMutation({
    mutationFn: async (amountRaw: bigint): Promise<string> => {
      const ownerAddress = wallet.address
      if (!ownerAddress) throw new Error('Wallet not connected')
      if (amountRaw <= 0n) throw new Error('Deposit amount must be greater than zero.')
      const quoteMint = getQuoteMint()
      if (!quoteMint) throw new Error('EXPO_PUBLIC_QUOTE_MINT is not set.')
      const [vaultPda] = await findVaultPda(ownerAddress as never)
      const vaultQuoteAta = (await findAtaAddress(vaultPda as string, quoteMint.toString()))[0]
      const ownerQuoteAta = (await findAtaAddress(ownerAddress, quoteMint.toString()))[0]

      return buildAndSend(mobileWallet, ownerAddress, (walletSigner) => [
        getDepositQuoteInstruction({
          owner: walletSigner,
          vault: vaultPda as never,
          vaultQuoteAta: vaultQuoteAta as never,
          ownerQuoteAta: ownerQuoteAta as never,
          amount: amountRaw,
        }),
      ])
    },
    onSettled: invalidate,
  })

  const withdrawMutation = useMutation({
    mutationFn: async (amountRaw: bigint): Promise<string> => {
      const ownerAddress = wallet.address
      if (!ownerAddress) throw new Error('Wallet not connected')
      if (amountRaw <= 0n) throw new Error('Withdraw amount must be greater than zero.')
      const quoteMint = getQuoteMint()
      if (!quoteMint) throw new Error('EXPO_PUBLIC_QUOTE_MINT is not set.')
      const [vaultPda] = await findVaultPda(ownerAddress as never)
      const vaultQuoteAta = (await findAtaAddress(vaultPda as string, quoteMint.toString()))[0]
      const ownerQuoteAta = (await findAtaAddress(ownerAddress, quoteMint.toString()))[0]

      const rpc = getVaultRpc(mobileWallet)
      // Use jsonParsed getTokenAccountsByOwner (never hits Solana's 128B base58 limit).
      const ownerAtas = await rpc
        .getTokenAccountsByOwner(
          ownerAddress as never,
          { mint: quoteMint as never },
          { encoding: 'jsonParsed', commitment: 'confirmed' },
        )
        .send()
      return buildAndSend(mobileWallet, ownerAddress, (walletSigner) => {
        const instructions: Instruction[] = []
        if (ownerAtas.value.length === 0) {
          instructions.push(
            buildCreateAtaInstruction({
              payer: ownerAddress,
              ata: ownerQuoteAta,
              owner: ownerAddress,
              mint: quoteMint.toString(),
            }),
          )
        }
        instructions.push(
          getWithdrawQuoteInstruction({
            owner: walletSigner,
            vault: vaultPda as never,
            vaultQuoteAta: vaultQuoteAta as never,
            ownerQuoteAta: ownerQuoteAta as never,
            amount: amountRaw,
          }),
        )
        return instructions
      })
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
      const ownerAddress = wallet.address
      if (!ownerAddress) throw new Error('Wallet not connected')
      const quoteMint = getQuoteMint()
      if (!quoteMint) throw new Error('EXPO_PUBLIC_QUOTE_MINT is not set.')
      return buildAndSend(mobileWallet, ownerAddress, async (walletSigner) => [
        await buildFaucetAirdropIx(walletSigner, ownerAddress, quoteMint.toString(), amountRaw),
      ])
    },
    onSettled: invalidate,
  })

  /**
   * Single-step batched Vault Arming: combines initialize_vault + faucet_airdrop
   * + deposit_quote into ONE MWA transaction so new users sign once and land
   * straight on an armed, funded vault. Idempotent when vault already exists.
   */
  const deployAndFundMutation = useMutation({
    mutationFn: async (input: {
      init?: InitializeVaultInput
      vaultExists: boolean
      airdropAmountRaw: bigint
      depositAmountRaw: bigint
    }): Promise<string> => {
      const ownerAddress = wallet.address
      if (!ownerAddress) throw new Error('Wallet not connected')
      const quoteMint = getQuoteMint()
      if (!quoteMint) throw new Error('EXPO_PUBLIC_QUOTE_MINT is not set — the devnet quote mint is required.')
      if (!input.vaultExists && !input.init) {
        throw new Error('Vault initialization requires the hardware key + policy')
      }
      if (input.vaultExists && input.airdropAmountRaw <= 0n && input.depositAmountRaw <= 0n) {
        throw new Error('Nothing to deploy or deposit.')
      }

      const [vaultPda] = await findVaultPda(ownerAddress as never)
      const vaultQuoteAta = (await findAtaAddress(vaultPda as string, quoteMint.toString()))[0]
      const ownerQuoteAta = (await findAtaAddress(ownerAddress, quoteMint.toString()))[0]

      return buildAndSend(mobileWallet, ownerAddress, async (walletSigner) => {
        const instructions: Instruction[] = []
        if (!input.vaultExists && input.init) {
          instructions.push(
            getInitializeVaultInstruction({
              owner: walletSigner,
              vault: vaultPda as never,
              quoteMint: quoteMint as never,
              vaultQuoteAta: vaultQuoteAta as never,
              hardwarePubkey: new Uint8Array(Buffer.from(input.init.hardwarePubkeyHex, 'hex')),
              attestationOracle: input.init.attestationOracle as never,
              hardCapQuotePerHour: input.init.hardCapQuotePerHour,
              maxAutonomousUsdPerHourE6: input.init.maxAutonomousUsdPerHourE6,
              minPoolLiquidityUsdE6: input.init.minPoolLiquidityUsdE6,
              maxTop10HolderBps: input.init.maxTop10HolderBps,
              blockMintable: input.init.blockMintable,
              blockFreezable: input.init.blockFreezable,
            }),
          )
        }
        if (input.airdropAmountRaw > 0n) {
          instructions.push(
            await buildFaucetAirdropIx(walletSigner, ownerAddress, quoteMint.toString(), input.airdropAmountRaw),
          )
        }
        if (input.depositAmountRaw > 0n) {
          instructions.push(
            getDepositQuoteInstruction({
              owner: walletSigner,
              vault: vaultPda as never,
              vaultQuoteAta: vaultQuoteAta as never,
              ownerQuoteAta: ownerQuoteAta as never,
              amount: input.depositAmountRaw,
            }),
          )
        }
        return instructions
      })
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
      const ownerAddress = wallet.address
      if (!ownerAddress) throw new Error('Wallet not connected')
      const [vaultPda] = await findVaultPda(ownerAddress as never)
      return buildAndSend(mobileWallet, ownerAddress, (walletSigner) => [
        getSetPolicyInstruction({
          owner: walletSigner,
          vault: vaultPda as never,
          maxAutonomousUsdPerHourE6: input.maxAutonomousUsdPerHourE6,
          minPoolLiquidityUsdE6: input.minPoolLiquidityUsdE6,
          maxTop10HolderBps: input.maxTop10HolderBps,
          blockMintable: input.blockMintable,
          blockFreezable: input.blockFreezable,
        }),
      ])
    },
    onSettled: invalidate,
  })

  return {
    initializeMutation,
    depositMutation,
    withdrawMutation,
    setPolicyMutation,
    fundDemoTokensMutation,
    deployAndFundMutation,
  }
}
