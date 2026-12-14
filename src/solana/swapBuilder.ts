import {
  appendTransactionMessageInstruction,
  createSolanaRpc,
  createTransactionMessage,
  generateKeyPairSigner,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  type Instruction,
} from '@solana/kit'
import {
  findPoolPda,
  findReserveAPda,
  findReserveBPda,
  findVaultPda,
  fetchAegisVault,
  fetchAmmPool,
  getBeginGuardedSwapInstruction,
  getFinalizeGuardedSwapInstruction,
  getSwapInstruction,
} from '@project/anchor'
import { getVaultProgramId, getQuoteMint } from '../features/vault/vault-addresses'
import { getExpoPublicEnvVariable } from '../utils/env'
import {
  buildCloseAccountInstruction,
  buildCreateAtaInstruction,
  buildInitializeAccount3Instruction,
  buildSecp256r1SigVerifyInstruction,
  buildSystemCreateAccountInstruction,
  findAtaAddress,
  TOKEN_PROGRAM_ID,
} from './precompile'
import { signIntentWithHardwareChip } from './hardware'

/**
 * Manual hardware-guarded swap (spec §5B2 "1-tap guarded swap"): the owner
 * picks a token on the Policy screen; the app builds
 *
 *   ix[0] Secp256r1SigVerify (hardware chip over the canonical 128-byte intent)
 *   ix[1] aegis_vault::begin_guarded_swap
 *   ix[2] aegis_devnet_amm::swap (real SPL swap into the vault's ATA)
 *   ix[3] aegis_vault::finalize_guarded_swap
 *
 * and hands the serialized transaction to MWA (owner = fee payer). The vault
 * program proves every leg — the wallet signature authorizes, it does not pay.
 */

export class SwapBuilderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SwapBuilderError'
  }
}

function getRpcUrl(): string {
  return getExpoPublicEnvVariable('EXPO_PUBLIC_SOLANA_RPC') ?? 'https://api.devnet.solana.com'
}

function getAmmProgramId(): string {
  return getExpoPublicEnvVariable('EXPO_PUBLIC_AMM_PROGRAM_ID') ?? 'DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe'
}

/** Canonical 128-byte co-sign intent (spec §3B). */
export function cosignIntentBytes(input: {
  vault: string
  targetMint: string
  quoteMint: string
  amountIn: bigint
  minOut: bigint
  nonce: bigint
  expiresAtTs: bigint
}): Uint8Array {
  const bytes = new Uint8Array(128)
  const view = new DataView(bytes.buffer)
  bytes.set(base58ToBytes(input.vault), 0)
  bytes.set(base58ToBytes(input.targetMint), 32)
  bytes.set(base58ToBytes(input.quoteMint), 64)
  view.setBigUint64(96, input.amountIn, true)
  view.setBigUint64(104, input.minOut, true)
  view.setBigUint64(112, input.nonce, true)
  view.setBigInt64(120, BigInt.asIntN(64, input.expiresAtTs), true)
  return bytes
}

/** Client-side constant-product quote with a slippage floor. */
export function quoteConstantProduct(reserveIn: bigint, reserveOut: bigint, amountIn: bigint, slippageBps: bigint): bigint {
  const feeBps = 30n
  const amountInEff = amountIn * (10_000n - feeBps)
  const out = (reserveOut * amountInEff) / (reserveIn * 10_000n + amountInEff)
  return (out * (10_000n - slippageBps)) / 10_000n
}

export interface HardwareSwapInput {
  /** Owner wallet (MWA account) = vault owner = fee payer. */
  ownerAddress: string
  /** The wallet-ui kit's TransactionSendingSigner — MWA signs + sends. */
  walletSigner: never
  /** Quote raw units to swap. */
  amountIn: bigint
  /** Target token mint (defaults to EXPO_PUBLIC_RISKY_MINT). */
  targetMint: string
  promptTitle?: string
  promptSubtitle?: string
}

/**
 * Runs the full hardware-guarded swap through MWA: builds the intent, prompts
 * the hardware chip, assembles the atomic transaction, signs with the wallet
 * (fee payer) and hands the serialized tx back for MWA signAndSend.
 */
export async function runHardwareGuardedSwap(
  input: HardwareSwapInput,
): Promise<{ txSig: string; intentHex: string }> {
  const vaultProgramId = getVaultProgramId().toString()
  const quoteMint = getQuoteMint()
  if (!quoteMint) throw new SwapBuilderError('EXPO_PUBLIC_QUOTE_MINT is not set — the vault quote mint is required.')
  const targetMint = input.targetMint
  if (targetMint === quoteMint) throw new SwapBuilderError('The target token is the quote token — pick another token.')

  const rpc = createSolanaRpc(getRpcUrl())
  const [vaultPda] = await findVaultPda({ owner: input.ownerAddress as never }, { programAddress: vaultProgramId as never })
  const vault = await fetchAegisVault(rpc, vaultPda as never)

  // Resolve the pool for (quote, target).
  const ammProgramId = getAmmProgramId()
  const [mintA, mintB] = pubkeyLess(quoteMint, targetMint) ? [quoteMint, targetMint] : [targetMint, quoteMint]
  const [poolPda] = await findPoolPda({ mintA: mintA as never, mintB: mintB as never }, { programAddress: ammProgramId as never })
  const pool = await fetchAmmPool(rpc, poolPda as never)
  const [reserveA] = await findReserveAPda({ pool: poolPda as never, mintA: mintA as never }, { programAddress: ammProgramId as never })
  const [reserveB] = await findReserveBPda({ pool: poolPda as never, mintB: mintB as never }, { programAddress: ammProgramId as never })
  const direction: 0 | 1 = quoteMint === mintA ? 0 : 1
  const reserveIn = direction === 0 ? pool.data.reserveA : pool.data.reserveB
  const reserveOut = direction === 0 ? pool.data.reserveB : pool.data.reserveA
  if (reserveIn <= 0n || reserveOut <= 0n) {
    throw new SwapBuilderError('The pool has no liquidity — fund it via the devnet bootstrap script first.')
  }
  const minOut = quoteConstantProduct(reserveIn, reserveOut, input.amountIn, 100n) // 1% slippage floor

  const nonce = vault.data.nonce
  const expiresAtTs = BigInt(Math.floor(Date.now() / 1000) + 60)
  const intent = cosignIntentBytes({
    vault: vaultPda as string,
    targetMint,
    quoteMint,
    amountIn: input.amountIn,
    minOut,
    nonce,
    expiresAtTs,
  })

  // Hardware chip signs the exact 128-byte intent (biometric prompt).
  const hardware = await signIntentWithHardwareChip(intent)

  // Accounts.
  const [vaultQuoteAta] = await findAtaAddress(vaultPda as string, quoteMint)
  const [vaultDestAta] = await findAtaAddress(vaultPda as string, targetMint)

  // Ephemeral executor escrow: begin_guarded_swap REQUIRES the escrow to
  // start empty (it funds the escrow itself from the vault's ATA at the end
  // of begin), the swap leg then spends exactly amountIn from it, and
  // finalize requires it empty again. A fresh token account satisfies all
  // three provably — and the owner's own quote balance is never touched.
  // Layout proven live on devnet: prep tx 425B + atomic main tx 907B.
  const escrowSigner = await generateKeyPairSigner()
  const escrowAta = escrowSigner.address
  const escrowRent = await rpc.getMinimumBalanceForRentExemption(165n).send()

  // SPL token accounts are 165 bytes (>128B base58 limit) — explicit base64 required by Solana JSON-RPC.
  const destExists =
    (await rpc.getAccountInfo(vaultDestAta as never, { encoding: 'base64', commitment: 'confirmed' }).send()).value !=
    null
  if (destExists === false) {
    // Prep tx: create the fresh escrow (createAccount + initializeAccount3)
    // and the vault's dest ATA when missing — owner pays the rent via MWA.
    const { value: prepBh } = await rpc.getLatestBlockhash().send()
    let prepMessage = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(input.walletSigner, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(prepBh, m),
    ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
    const prepIxs: Instruction[] = [
      buildSystemCreateAccountInstruction({
        payer: input.ownerAddress,
        newAccount: escrowSigner,
        space: 165,
        lamports: escrowRent,
        ownerProgram: TOKEN_PROGRAM_ID,
      }),
      buildInitializeAccount3Instruction({
        account: escrowAta,
        mint: quoteMint,
        owner: input.ownerAddress,
      }),
      buildCreateAtaInstruction({ payer: input.ownerAddress, ata: vaultDestAta as string, owner: vaultPda as string, mint: targetMint }),
    ]
    for (const ix of prepIxs) {
      prepMessage = appendTransactionMessageInstruction(ix, prepMessage) as typeof prepMessage
    }
    await signAndSendTransactionMessageWithSigners(prepMessage as never)
  } else {
    // Dest exists — a bare escrow-creation prep still needs its own tx.
    const { value: prepBh } = await rpc.getLatestBlockhash().send()
    let prepMessage = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(input.walletSigner, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(prepBh, m),
    ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
    const prepIxs: Instruction[] = [
      buildSystemCreateAccountInstruction({
        payer: input.ownerAddress,
        newAccount: escrowSigner,
        space: 165,
        lamports: escrowRent,
        ownerProgram: TOKEN_PROGRAM_ID,
      }),
      buildInitializeAccount3Instruction({
        account: escrowAta,
        mint: quoteMint,
        owner: input.ownerAddress,
      }),
    ]
    for (const ix of prepIxs) {
      prepMessage = appendTransactionMessageInstruction(ix, prepMessage) as typeof prepMessage
    }
    await signAndSendTransactionMessageWithSigners(prepMessage as never)
  }

  // Atomic flash-guard main tx (907B with the secp256r1 verify + escrow
  // close): the chip signature authorizes, the wallet pays fees, the vault
  // proves every leg — one skimmed base unit reverts the whole transaction.
  const instructions: Instruction[] = [
    buildSecp256r1SigVerifyInstruction({
      signature: hexToBytes(hardware.secp256r1SigHex),
      publicKey: hexToBytes(hardware.hardwarePubkeyHex),
      message: intent,
    }),
    getBeginGuardedSwapInstruction({
      executor: input.walletSigner,
      vault: vaultPda as never,
      vaultQuoteAta: vaultQuoteAta as never,
      executorQuoteAta: escrowAta as never,
      vaultDestAta: vaultDestAta as never,
      targetMint: targetMint as never,
      amountIn: input.amountIn,
      minOut,
      nonce,
      expiresAtTs,
      mode: 1,
    }),
    getSwapInstruction({
      user: input.walletSigner,
      pool: poolPda as never,
      userInAta: escrowAta as never,
      userOutAta: vaultDestAta as never,
      reserveInAta: (direction === 0 ? reserveA : reserveB) as never,
      reserveOutAta: (direction === 0 ? reserveB : reserveA) as never,
      direction,
      amountIn: input.amountIn,
      minOut,
    }),
    getFinalizeGuardedSwapInstruction({
      executor: input.walletSigner,
      vault: vaultPda as never,
      vaultDestAta: vaultDestAta as never,
      executorQuoteAta: escrowAta as never,
    }),
    // Close the ephemeral escrow — rent returns to the owner wallet.
    buildCloseAccountInstruction({
      account: escrowAta,
      destination: input.ownerAddress,
      owner: input.ownerAddress,
    }),
  ]

  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send()
  let message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(input.walletSigner, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
  ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
  for (const ix of instructions) {
    message = appendTransactionMessageInstruction(ix, message) as typeof message
  }
  // MWA authorizes + signs + sends; the vault PDA signs inside the program.
  const signatureBytes = await signAndSendTransactionMessageWithSigners(message as never)
  const { base58Encode } = await import('../utils/bytes')
  return { txSig: base58Encode(signatureBytes), intentHex: Buffer.from(intent).toString('hex') }
}

// ---------------------------------------------------------------------------
// base58/base64 helpers (kit codecs via plain implementations — small + typed)
// ---------------------------------------------------------------------------

/** Canonical pubkey ordering (raw bytes) — base58 string order diverges. */
export function pubkeyLess(a: string, b: string): boolean {
  const ba = base58ToBytes(a)
  const bb = base58ToBytes(b)
  for (let i = 0; i < 32; i++) {
    const x = ba[i] ?? 0
    const y = bb[i] ?? 0
    if (x !== y) return x < y
  }
  return false
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BASE58_MAP: Record<string, number> = {}
for (let i = 0; i < BASE58_ALPHABET.length; i++) {
  const char = BASE58_ALPHABET[i]
  if (char !== undefined) BASE58_MAP[char] = i
}

export function base58ToBytes(value: string): Uint8Array {
  const bytes: number[] = [0]
  for (const char of value) {
    const digit = BASE58_MAP[char]
    if (digit === undefined) throw new Error(`Invalid base58 character: ${char}`)
    let carry = digit
    for (let i = 0; i < bytes.length; i++) {
      const current = bytes[i] ?? 0
      const total = current * 58 + carry
      bytes[i] = total & 0xff
      carry = Math.floor(total / 256)
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry = Math.floor(carry / 256)
    }
  }
  for (const char of value) {
    if (char === '1') bytes.push(0)
    else break
  }
  return new Uint8Array(bytes.reverse())
}

function hexToBytes(hex: string): Uint8Array {
  return new Uint8Array(
    (hex.match(/.{1,2}/g) ?? []).map((byte) => parseInt(byte, 16)),
  )
}

