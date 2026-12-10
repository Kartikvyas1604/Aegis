import {
  appendTransactionMessageInstruction,
  airdropFactory,
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  lamports,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit'
import nacl from 'tweetnacl'
import {
  VAULT_PROGRAM_ID,
  AMM_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  base58Decode,
  base58Encode,
  buildCreateAtaInstruction,
  buildEd25519SigVerifyInstruction,
  buildSecp256r1SigVerifyInstruction,
  findAtaAddress,
} from './precompiles'
import {
  fetchAegisVault,
  fetchAmmPool,
  findPoolPda,
  findReserveAPda,
  findReserveBPda,
  findVaultPda,
  getBeginGuardedSwapInstruction,
  getFinalizeGuardedSwapInstruction,
  getSwapInstruction,
} from '../../anchor/src'
import type { Attestation } from './config'

/**
 * The flash-guard transaction builder — the exact atomic composition proven
 * by the adversarial anchor test suite:
 *
 *   ix[0] Ed25519SigVerify (oracle attestation)  | Secp256r1SigVerify (hardware)
 *   ix[1] aegis_vault::begin_guarded_swap
 *   ix[2] aegis_devnet_amm::swap (real SPL swap into the vault's ATA)
 *   ix[3] aegis_vault::finalize_guarded_swap
 *
 * The agent is an untrusted executor: the vault program proves every swap it
 * drives, so the agent wallet carries zero vault funds and pays only fees.
 */

export interface AgentKeypair {
  secretKey: Uint8Array
  address: string
}

export async function agentSigner(keypair: nacl.SignKeyPair): Promise<AgentKeypair & { kitSigner: KeyPairSigner }> {
  const kitSigner = await createKeyPairSignerFromPrivateKeyBytes(keypair.secretKey.subarray(0, 32))
  return { secretKey: keypair.secretKey, address: base58Encode(keypair.publicKey), kitSigner }
}

export interface Kit {
  rpc: ReturnType<typeof createSolanaRpc>
  sendAndConfirm: ReturnType<typeof sendAndConfirmTransactionFactory>
}

/**
 * Sends the transaction using base64 wire encoding — devnet/mainnet RPCs
 * reject base58-encoded payloads larger than 128 bytes.
 */
export async function sendTx(
  kit: Kit,
  tx: Awaited<ReturnType<typeof signTransactionMessageWithSigners>>,
): Promise<string> {
  const { getBase64EncodedWireTransaction } = await import('@solana/kit')
  const wire = getBase64EncodedWireTransaction(tx as never)
  await kit.sendAndConfirm(wire as never, { commitment: 'confirmed' })
  return (await import('@solana/kit')).getSignatureFromTransaction(tx)
}

export function createKit(rpcUrl: string): Kit {
  const rpc = createSolanaRpc(rpcUrl)
  const rpcSubscriptions = createSolanaRpcSubscriptions(rpcUrl.replace(/^http/, 'ws'))
  return { rpc, sendAndConfirm: sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions }) }
}

export interface SwapContext {
  vaultPda: string
  quoteMint: string
  targetMint: string
  poolPda: string
  reserveInAta: string
  reserveOutAta: string
  direction: 0 | 1
  escrowAta: string
  vaultDestAta: string
  agentAddress: string
  nonce: bigint
  amountIn: bigint
  minOut: bigint
  expiresAtTs: bigint
}

export async function readVaultState(rpc: Kit['rpc'], owner: string) {
  const [vaultPda] = await findVaultPda({ owner: owner as never }, { programAddress: VAULT_PROGRAM_ID as never })
  const vault = await fetchAegisVault(rpc, vaultPda as never)
  return { vaultPda: vaultPda as string, vault }
}

export async function readAmmPool(rpc: Kit['rpc'], mintA: string, mintB: string) {
  const [poolPda] = await findPoolPda({ mintA: mintA as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
  const pool = await fetchAmmPool(rpc, poolPda as never)
  const [reserveA] = await findReserveAPda({ pool: poolPda as never, mintA: mintA as never }, { programAddress: AMM_PROGRAM_ID as never })
  const [reserveB] = await findReserveBPda({ pool: poolPda as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
  return { poolPda: poolPda as string, pool, reserveA: reserveA as string, reserveB: reserveB as string }
}

/** Client-side constant-product quote (mirrors the AMM math + slippage floor). */
export function quoteConstantProduct(reserveIn: bigint, reserveOut: bigint, amountIn: bigint, slippageBps: bigint): bigint {
  const feeBps = 30n
  const amountInEff = amountIn * (10_000n - feeBps)
  const out = (reserveOut * amountInEff) / (reserveIn * 10_000n + amountInEff)
  return (out * (10_000n - slippageBps)) / 10_000n
}

/** Canonical 128-byte co-sign intent (spec 3B) — what the hardware chip signs. */
export function canonicalIntentBytes(input: {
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
  bytes.set(base58Decode(input.vault), 0)
  bytes.set(base58Decode(input.targetMint), 32)
  bytes.set(base58Decode(input.quoteMint), 64)
  view.setBigUint64(96, input.amountIn, true)
  view.setBigUint64(104, input.minOut, true)
  view.setBigUint64(112, input.nonce, true)
  view.setBigInt64(120, input.expiresAtTs, true)
  return bytes
}

export interface GuardedSwapPlan {
  kind: 'autonomous' | 'hardware'
  attestation?: Attestation
  hardware?: { secp256r1SigHex: string; hardwarePubkeyHex: string }
  intent: Uint8Array
  context: SwapContext
}

/** Compiles a fee-payer + blockhash + instructions message into a signed tx. */
export async function compileAndSign(
  kit: Kit,
  feePayer: KeyPairSigner,
  instructions: Instruction[],
): Promise<Awaited<ReturnType<typeof signTransactionMessageWithSigners>>> {
  const { value: latestBlockhash } = await kit.rpc.getLatestBlockhash().send()
  let message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
  )
  for (const ix of instructions) {
    message = appendTransactionMessageInstruction(ix, message as never) as typeof message
  }
  return signTransactionMessageWithSigners(message as never)
}

/** Builds + signs the guarded-swap transaction (fee payer = agent). */
export async function buildGuardedSwapTx(
  kit: Kit,
  agent: AgentKeypair & { kitSigner: KeyPairSigner },
  plan: GuardedSwapPlan,
): Promise<Awaited<ReturnType<typeof signTransactionMessageWithSigners>>> {
  const ctx = plan.context
  const instructions: Instruction[] = []

  if (plan.kind === 'autonomous') {
    if (!plan.attestation) throw new Error('Attestation required for autonomous mode')
    const attestation = Uint8Array.from(Buffer.from(plan.attestation.attestationHex, 'hex'))
    const signature = base58Decode(plan.attestation.attestationSignature)
    const oracleBytes = base58Decode(plan.attestation.oracle)
    instructions.push(buildEd25519SigVerifyInstruction({ signature, publicKey: oracleBytes, message: attestation }))
  } else {
    if (!plan.hardware) throw new Error('Hardware signature required for hardware mode')
    instructions.push(
      buildSecp256r1SigVerifyInstruction({
        signature: Uint8Array.from(Buffer.from(plan.hardware.secp256r1SigHex, 'hex')),
        publicKey: Uint8Array.from(Buffer.from(plan.hardware.hardwarePubkeyHex, 'hex')),
        message: plan.intent,
      }),
    )
  }

  const [vaultQuoteAta] = await findAtaAddress(ctx.vaultPda, ctx.quoteMint)
  instructions.push(
    getBeginGuardedSwapInstruction({
      executor: agent.kitSigner,
      vault: ctx.vaultPda as never,
      vaultQuoteAta: vaultQuoteAta as never,
      executorQuoteAta: ctx.escrowAta as never,
      vaultDestAta: ctx.vaultDestAta as never,
      targetMint: ctx.targetMint as never,
      amountIn: ctx.amountIn,
      minOut: ctx.minOut,
      nonce: ctx.nonce,
      expiresAtTs: ctx.expiresAtTs,
      mode: plan.kind === 'autonomous' ? 0 : 1,
    }),
  )

  instructions.push(
    getSwapInstruction({
      user: agent.kitSigner,
      pool: ctx.poolPda as never,
      userInAta: ctx.escrowAta as never,
      userOutAta: ctx.vaultDestAta as never,
      reserveInAta: ctx.reserveInAta as never,
      reserveOutAta: ctx.reserveOutAta as never,
      direction: ctx.direction,
      amountIn: ctx.amountIn,
      minOut: ctx.minOut,
    }),
  )

  instructions.push(
    getFinalizeGuardedSwapInstruction({
      executor: agent.kitSigner,
      vault: ctx.vaultPda as never,
      vaultDestAta: ctx.vaultDestAta as never,
      executorQuoteAta: ctx.escrowAta as never,
    }),
  )

  return compileAndSign(kit, agent.kitSigner, instructions)
}

/** Prep steps that may run in their own transaction: escrow + dest ATAs. */
export async function ensureSwapAccounts(
  kit: Kit,
  agent: AgentKeypair & { kitSigner: KeyPairSigner },
  ctx: Pick<SwapContext, 'vaultPda' | 'quoteMint' | 'targetMint' | 'escrowAta' | 'vaultDestAta' | 'agentAddress'>,
): Promise<void> {
  const [escrowInfo, destInfo] = await Promise.all([
    kit.rpc.getAccountInfo(ctx.escrowAta as never, { encoding: 'base64' }).send(),
    kit.rpc.getAccountInfo(ctx.vaultDestAta as never, { encoding: 'base64' }).send(),
  ])
  const ixs: Instruction[] = []
  if (!escrowInfo.value) {
    ixs.push(buildCreateAtaInstruction({ payer: ctx.agentAddress, ata: ctx.escrowAta, owner: ctx.agentAddress, mint: ctx.quoteMint }))
  }
  if (!destInfo.value) {
    ixs.push(buildCreateAtaInstruction({ payer: ctx.agentAddress, ata: ctx.vaultDestAta, owner: ctx.vaultPda, mint: ctx.targetMint }))
  }
  if (ixs.length === 0) return
  const tx = await compileAndSign(kit, agent.kitSigner, ixs)
  await sendTx(kit, tx as never)
}

/** Live token balance of a token account (null when it does not exist). */
export async function tokenBalance(rpc: Kit['rpc'], ata: string): Promise<bigint | null> {
  const info = await rpc.getAccountInfo(ata as never, { encoding: 'base64' }).send()
  if (!info.value) return null
  return Buffer.from(info.value.data[0], 'base64').readBigUInt64LE(64)
}

/** Direct airdrop for the fund CLI (devnet/testnet only). */
export async function airdropTo(rpcUrl: string, address: string, solAmount: number): Promise<void> {
  const rpc = createSolanaRpc(rpcUrl)
  const rpcSubscriptions = createSolanaRpcSubscriptions(rpcUrl.replace(/^http/, 'ws'))
  const airdrop = airdropFactory({ rpc, rpcSubscriptions })
  await airdrop({
    commitment: 'confirmed',
    lamports: lamports(BigInt(Math.floor(solAmount * 1_000_000_000))),
    recipientAddress: address as never,
  })
}

/** Real SOL transfer from a payer keypair (devnet RPC faucet is closed). */
export async function transferSol(
  rpcUrl: string,
  payer: KeyPairSigner,
  destination: string,
  solAmount: number,
): Promise<string> {
  const rpc = createSolanaRpc(rpcUrl)
  const rpcSubscriptions = createSolanaRpcSubscriptions(rpcUrl.replace(/^http/, 'ws'))
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })
  // system_program::transfer: u32 LE tag 2 + u64 LE lamports.
  const amount = BigInt(Math.floor(solAmount * 1_000_000_000))
  const data = new Uint8Array(12)
  const view = new DataView(data.buffer)
  view.setUint32(0, 2, true)
  view.setBigUint64(4, amount, true)
  const instruction: Instruction = {
    programAddress: SYSTEM_PROGRAM_ID as never,
    accounts: [
      { address: payer.address as never, role: 3 },
      { address: destination as never, role: 1 },
    ],
    data,
  }
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send()
  let message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
  ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
  message = appendTransactionMessageInstruction(instruction, message) as typeof message
  const tx = await signTransactionMessageWithSigners(message as never)
  await sendAndConfirm(tx as never, { commitment: 'confirmed' })
  return (await import('@solana/kit')).getSignatureFromTransaction(tx)
}

/** Derives the vault PDA for an owner without touching the network. */
export async function deriveVaultPda(owner: string): Promise<string> {
  const [vaultPda] = await findVaultPda({ owner: owner as never }, { programAddress: VAULT_PROGRAM_ID as never })
  return vaultPda as string
}
