/**
 * Proves the APP's new ephemeral-escrow guarded swap on the real devnet
 * vault — the exact instruction sequence swapBuilder.ts emits:
 *   SigVerify → createAccount → initializeAccount3 → createIdempotentATA →
 *   begin → swap → finalize → closeAccount
 * Funded by the vault (not the owner's tokens), escrow closed at the end.
 */
import { readFileSync } from 'node:fs'
import { createPrivateKey, createSign } from 'node:crypto'
import {
  appendTransactionMessageInstruction,
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPairSigner,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  getSignatureFromTransaction,
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
  getBase64EncodedWireTransaction,
} from '@solana/kit'
import { AMM_PROGRAM_ID, VAULT_PROGRAM_ID, base58Decode, base58ToBytes, findAtaAddress, buildCreateAtaInstruction, buildSecp256r1SigVerifyInstruction } from '../src/precompiles'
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

/** Canonical pubkey ordering (raw bytes) — base58 string order diverges. */
function pubkeyLess(a: string, b: string): boolean {
  const ba = base58ToBytes(a)
  const bb = base58ToBytes(b)
  for (let i = 0; i < 32; i++) {
    if ((ba[i] ?? 0) !== (bb[i] ?? 0)) return (ba[i] ?? 0) < (bb[i] ?? 0)
  }
  return false
}

const SOLANA_RPC = 'https://api.devnet.solana.com'
const QUOTE = 'AFXi5YNE4vcWrkpRJDbG5VbRVDMNwEsBg6WKZQmMQKZ5'
const RISKY = '7BDxo5d2Lp8ydLKAq4vGod8ALoThtr3kBfU7sKjNvcdU'

// Hardware key = the enrolled demo key (persisted PKCS8 DER).
const derB64 = readFileSync('.env', 'utf8')
  .split('\n')
  .find((l) => l.startsWith('DEMO_HARDWARE_SECRET='))
  ?.split('=')[1]
if (!derB64) throw new Error('DEMO_HARDWARE_SECRET missing in aegis-agent/.env')
const privateKey = createPrivateKey({ key: Buffer.from(derB64, 'base64'), format: 'der', type: 'pkcs8' })
const jwk = privateKey.export({ format: 'jwk' }) as { x?: string; y?: string }
const x = Buffer.from((jwk.x ?? '').replace(/-/g, '+').replace(/_/g, '/'), 'base64')
const y = Buffer.from((jwk.y ?? '').replace(/-/g, '+').replace(/_/g, '/'), 'base64')
const hwPub = new Uint8Array([(y[y.length - 1] & 1) === 1 ? 0x03 : 0x02, ...x])
const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')
const P256_HALF = BigInt('0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8')
function signLowS(msg: Uint8Array): Uint8Array {
  const der = createSign('sha256').update(msg).sign(privateKey) as Buffer
  let idx = 2
  const rLen = der[idx + 1]
  const r = der.subarray(idx + 2, idx + 2 + rLen)
  idx += 2 + rLen
  const sLen = der[idx + 1]
  let s = BigInt(`0x${Buffer.from(der.subarray(idx + 2, idx + 2 + sLen)).toString('hex')}`)
  const rBi = BigInt(`0x${r.toString('hex')}`)
  if (s > P256_HALF) s = P256_N - s
  const f32 = (v: bigint): Uint8Array => new Uint8Array(Buffer.from(v.toString(16).padStart(64, '0'), 'hex'))
  return Uint8Array.from([...f32(rBi), ...f32(s)])
}

/** 128-byte canonical intent (spec §3B) — same as the app's cosignIntentBytes. */
function intentBytes(input: {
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

/** 1% slippage floor, constant product with the 0.3% AMM fee. */
function quoteCp(reserveIn: bigint, reserveOut: bigint, amountIn: bigint, slippageBps: bigint): bigint {
  const feeBps = 30n
  const eff = amountIn * (10_000n - feeBps)
  const out = (reserveOut * eff) / (reserveIn * 10_000n + eff)
  return (out * (10_000n - slippageBps)) / 10_000n
}

async function main(): Promise<void> {
  const payerSecret = new Uint8Array(JSON.parse(readFileSync(`${process.env.HOME}/.config/solana/id.json`, 'utf8')) as number[])
  const owner = await createKeyPairSignerFromPrivateKeyBytes(payerSecret.subarray(0, 32))
  const rpc = createSolanaRpc(SOLANA_RPC)
  const rpcSubscriptions = createSolanaRpcSubscriptions(SOLANA_RPC.replace(/^http/, 'ws'))
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })

  const [vaultPda] = await findVaultPda({ owner: owner.address as never }, { programAddress: VAULT_PROGRAM_ID as never })
  const vault = await fetchAegisVault(rpc, vaultPda as never)
  const vaultQuoteAta = (await findAtaAddress(vaultPda as string, QUOTE))[0]
  const quoteInfo = await rpc.getAccountInfo(vaultQuoteAta as never, { encoding: 'base64' }).send()
  const quoteRaw = quoteInfo.value ? Buffer.from(quoteInfo.value.data[0], 'base64').readBigUInt64LE(64) : 0n
  console.log(`vault ${vaultPda} nonce=${vault.data.nonce} quoteRaw=${quoteRaw}`)
  if (quoteRaw === 0n) throw new Error('Vault has no quote balance to swap')
  const vaultDestAta = (await findAtaAddress(vaultPda as string, RISKY))[0]

  const [mintA, mintB] = pubkeyLess(QUOTE, RISKY) ? [QUOTE, RISKY] : [RISKY, QUOTE]
  const [poolPda] = await findPoolPda({ mintA: mintA as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
  const pool = await fetchAmmPool(rpc, poolPda as never)
  const [reserveA] = await findReserveAPda({ pool: poolPda as never, mintA: mintA as never }, { programAddress: AMM_PROGRAM_ID as never })
  const [reserveB] = await findReserveBPda({ pool: poolPda as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
  const direction: 0 | 1 = QUOTE === mintA ? 0 : 1
  const reserveIn = direction === 0 ? pool.data.reserveA : pool.data.reserveB
  const reserveOut = direction === 0 ? pool.data.reserveB : pool.data.reserveA
  console.log(`pool ${poolPda} reserveIn=${reserveIn} reserveOut=${reserveOut}`)

  const amountIn = 1_000_000n // 1.000000 quote — the app's demo trade size
  const minOut = quoteCp(reserveIn, reserveOut, amountIn, 100n)
  const nonce = vault.data.nonce
  const expiresAtTs = BigInt(Math.floor(Date.now() / 1000) + 60)
  const intent = intentBytes({ vault: vaultPda as string, targetMint: RISKY, quoteMint: QUOTE, amountIn, minOut, nonce, expiresAtTs })
  const hwSig = signLowS(intent)
  console.log(`intent ${Buffer.from(intent).toString('hex').slice(0, 24)}… amountIn=${amountIn} minOut=${minOut}`)

  // Ephemeral escrow — the app's exact sequence.
  const escrowSigner: KeyPairSigner = await generateKeyPairSigner()
  const escrowAta = escrowSigner.address
  const escrowRent = await rpc.getMinimumBalanceForRentExemption(165n).send()
  console.log(`ephemeral escrow ${escrowAta} rent=${escrowRent}`)

  const buildSystemCreateAccount = (input: { payer: string; newAccount: KeyPairSigner; space: number; lamports: bigint; ownerProgram: string }): Instruction => {
    const data = new Uint8Array(52)
    const view = new DataView(data.buffer)
    view.setUint32(0, 0, true)
    view.setBigUint64(4, input.lamports, true)
    view.setBigUint64(12, BigInt(input.space), true)
    data.set(base58ToBytes(input.ownerProgram), 20)
    return {
      programAddress: '11111111111111111111111111111111' as never,
      accounts: [
        { address: input.payer as never, role: 3 },
        { address: input.newAccount.address as never, role: 3, signer: input.newAccount },
        { address: input.ownerProgram as never, role: 0 },
      ] as never,
      data,
    } as never as Instruction
  }
  const buildInitializeAccount3 = (input: { account: string; mint: string; owner: string }): Instruction => {
    const data = new Uint8Array(1 + 32)
    data[0] = 18
    data.set(base58ToBytes(input.owner), 1)
    return {
      programAddress: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as never,
      accounts: [
        { address: input.account as never, role: 1 },
        { address: input.mint as never, role: 0 },
        { address: input.owner as never, role: 0 },
      ],
      data,
    } as never as Instruction
  }
  const buildCloseAccount = (input: { account: string; destination: string; owner: string }): Instruction => {
    return {
      programAddress: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as never,
      accounts: [
        { address: input.account as never, role: 1 },
        { address: input.destination as never, role: 1 },
        { address: input.owner as never, role: 2 },
      ],
      data: new Uint8Array([9]),
    } as never as Instruction
  }
  const buildSecpIx = (input: { signature: Uint8Array; publicKey: Uint8Array; message: Uint8Array }): Instruction => {
    // 16-byte precompile header (0x01 sig count, 0x00 pad, u16 offsets) —
    // pk-before-sig wire format, identical to the app's builder.
    const data = new Uint8Array(
      16 + input.publicKey.length + input.signature.length + input.message.length,
    )
    const view = new DataView(data.buffer)
    data[0] = 1
    data[1] = 0
    const pkOff = 16
    const sigOff = pkOff + input.publicKey.length
    const msgOff = sigOff + input.signature.length
    view.setUint16(2, input.publicKey.length, true)
    view.setUint16(4, input.signature.length, true)
    view.setUint16(6, input.message.length, true)
    view.setUint16(8, 0, true)
    view.setUint16(10, pkOff, true)
    view.setUint16(12, sigOff, true)
    view.setUint16(14, msgOff, true)
    data.set(input.publicKey, pkOff)
    data.set(input.signature, sigOff)
    data.set(input.message, msgOff)
    return {
      programAddress: 'Secp256r1SigVerify1111111111111111111111111' as never,
      accounts: [],
      data,
    } as never as Instruction
  }

  // PREP tx: fresh empty escrow (createAccount + initializeAccount3).
  {
    const { value: prepBh } = await rpc.getLatestBlockhash().send()
    let prep = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(owner, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(prepBh, m),
    )
    prep = appendTransactionMessageInstruction(buildSystemCreateAccount({ payer: owner.address, newAccount: escrowSigner, space: 165, lamports: escrowRent, ownerProgram: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }), prep as never) as typeof prep
    prep = appendTransactionMessageInstruction(buildInitializeAccount3({ account: escrowAta, mint: QUOTE, owner: owner.address }), prep as never) as typeof prep
    const prepTx = await signTransactionMessageWithSigners(prep as never)
    const prepWire = getBase64EncodedWireTransaction(prepTx as never)
    console.log(`prep tx bytes: ${Buffer.from(prepWire, 'base64').length}`)
    await sendAndConfirm(prepTx as never, { commitment: 'confirmed' })
    console.log('prep: escrow created (empty)')
  }

  const instructions: Instruction[] = [
    buildSecp256r1SigVerifyInstruction({ signature: hwSig, publicKey: hwPub, message: intent }),
    getBeginGuardedSwapInstruction({
      executor: owner,
      vault: vaultPda as never,
      vaultQuoteAta: vaultQuoteAta as never,
      executorQuoteAta: escrowAta as never,
      vaultDestAta: vaultDestAta as never,
      targetMint: RISKY as never,
      amountIn,
      minOut,
      nonce,
      expiresAtTs,
      mode: 1,
    }),
    getSwapInstruction({
      user: owner,
      pool: poolPda as never,
      userInAta: escrowAta as never,
      userOutAta: vaultDestAta as never,
      reserveInAta: (direction === 0 ? reserveA : reserveB) as never,
      reserveOutAta: (direction === 0 ? reserveB : reserveA) as never,
      direction,
      amountIn,
      minOut,
    }),
    getFinalizeGuardedSwapInstruction({
      executor: owner,
      vault: vaultPda as never,
      vaultDestAta: vaultDestAta as never,
      executorQuoteAta: escrowAta as never,
    }),
    buildCloseAccount({ account: escrowAta, destination: owner.address, owner: owner.address }),
  ]

  const { value: bh } = await rpc.getLatestBlockhash().send()
  let message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(owner, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
  )
  for (const ix of instructions) message = appendTransactionMessageInstruction(ix, message as never) as typeof message
  const tx = await signTransactionMessageWithSigners(message as never)
  const wire = getBase64EncodedWireTransaction(tx as never)
  console.log(`main tx bytes (with close): ${Buffer.from(wire, 'base64').length}`)
  await sendAndConfirm(tx as never, { commitment: 'confirmed' })
  const sig = getSignatureFromTransaction(tx)
  console.log(`✅ settled onchain: ${sig}`)

  // Post-state: escrow account must be GONE (closed), vault holds the payout.
  const escrowAfter = await rpc.getAccountInfo(escrowAta as never).send()
  const vaultAfter = await fetchAegisVault(rpc, vaultPda as never)
  console.log(`escrow account exists after close: ${escrowAfter.value != null}`)
  console.log(`vault nonce advanced: ${vaultAfter.data.nonce} (was ${vault.data.nonce})`)
}

main().catch((error) => {
  const solErr = error as { cause?: { context?: { logs?: string[]; __code?: number; code?: number; index?: number } }; message?: string }
  console.error('verify failed:', solErr.message, JSON.stringify(solErr.cause?.context ?? {}, (_k, v) => (typeof v === 'bigint' ? String(v) : v)).slice(0, 200))
  if (solErr.cause?.context?.logs) console.error(solErr.cause.context.logs.join('\n'))
  process.exit(1)
})
