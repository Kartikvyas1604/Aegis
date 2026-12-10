/**
 * DEVNET FLASH-GUARD VERIFICATION — drives one real autonomous flash-guard
 * swap on devnet with an attestation signed by the REAL oracle key (the same
 * Ed25519 identity the proxy uses; CoinGecko fetch is bypassed here to prove
 * the onchain path while the analyst key is being configured).
 *
 * Proves on devnet: Ed25519 precompile verification, begin/finalize
 * introspection, real AMM swap into the vault-owned ATA, nonce advance.
 * Run: pnpm exec tsx scripts/verify-devnet-swap.ts [safe|risky]
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import nacl from 'tweetnacl'
import {
  appendTransactionMessageInstruction,
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  lamports,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
  signTransactionMessageWithSigners,
  type Instruction,
} from '@solana/kit'
import { AMM_PROGRAM_ID, VAULT_PROGRAM_ID, base58Decode, base58Encode, buildCreateAtaInstruction, buildEd25519SigVerifyInstruction, findAtaAddress } from '../src/precompiles'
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

const SOLANA_RPC = process.env.SOLANA_RPC ?? 'https://api.devnet.solana.com'

function readEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {}
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
      if (match) out[match[1]] = match[2]
    }
  } catch {
    // Missing file — caller surfaces the requirement.
  }
  return out
}

function log(line: string): void {
  console.log(`  ${line}`)
}

async function main(): Promise<void> {
  const kind = (process.argv[2] ?? 'safe') as 'safe' | 'risky'
  const agentEnv = readEnvFile(new URL('../.env', import.meta.url).pathname)
  const proxyEnv = readEnvFile(new URL('../../aegis-proxy/.env', import.meta.url).pathname)
  const vaultPda = agentEnv.VAULT_PUBKEY
  const riskyMint = agentEnv.DEVNET_RISKY_MINT
  if (!vaultPda || !riskyMint) throw new Error('Run scripts/setup-devnet.ts first (VAULT_PUBKEY + DEVNET_RISKY_MINT required)')
  if (!proxyEnv.ORACLE_SECRET_KEY) throw new Error('aegis-proxy/.env must contain ORACLE_SECRET_KEY')

  const oracleKeypair = nacl.sign.keyPair.fromSecretKey(new Uint8Array(Buffer.from(proxyEnv.ORACLE_SECRET_KEY, 'base64')))
  const oracleAddress = base58Encode(oracleKeypair.publicKey)

  const agentSecret = new Uint8Array(base58Decode(agentEnv.AGENT_SECRET_KEY))
  const agentKeypair = nacl.sign.keyPair.fromSecretKey(agentSecret)
  const agent = await createKeyPairSignerFromPrivateKeyBytes(agentSecret.subarray(0, 32))
  const agentAddress = base58Encode(agentKeypair.publicKey)

  const rpc = createSolanaRpc(SOLANA_RPC)
  const rpcSubscriptions = createSolanaRpcSubscriptions(SOLANA_RPC.replace(/^http/, 'ws'))
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })

  const vault = await fetchAegisVault(rpc, vaultPda as never).catch((error) => {
    console.error('vault fetch failed:', error instanceof Error ? error.message : error)
    throw error
  })
  const quoteMint = vault.data.quoteMint
  const targetMint = kind === 'risky' ? riskyMint : quoteMint
  const amountIn = 1_000_000n
  const nonce = vault.data.nonce

  const [mintA, mintB] = quoteMint < targetMint ? [quoteMint, targetMint] : [targetMint, quoteMint]
  const [poolPda] = await findPoolPda({ mintA: mintA as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
  log(`derived pool ${poolPda} (mintA=${mintA.slice(0, 8)} mintB=${mintB.slice(0, 8)})`)
  const pool = await fetchAmmPool(rpc, poolPda as never)
  const [reserveA] = await findReserveAPda({ pool: poolPda as never, mintA: mintA as never }, { programAddress: AMM_PROGRAM_ID as never })
  const [reserveB] = await findReserveBPda({ pool: poolPda as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
  const direction: 0 | 1 = quoteMint === mintA ? 0 : 1
  const reserveIn = direction === 0 ? pool.data.reserveA : pool.data.reserveB
  const reserveOut = direction === 0 ? pool.data.reserveB : pool.data.reserveA
  const amountInEff = amountIn * 9_970n
  const out = (reserveOut * amountInEff) / (reserveIn * 10_000n + amountInEff)
  const minOut = (out * 99n) / 100n

  const escrowAta = (await findAtaAddress(agentAddress, quoteMint))[0]
  const vaultDestAta = (await findAtaAddress(vaultPda as string, targetMint))[0]
  const vaultQuoteAta = (await findAtaAddress(vaultPda as string, quoteMint))[0]

  log(`vault ${vaultPda} nonce=${nonce} quote=${quoteMint} target=${targetMint}`)
  log(`env: DEVNET_RISKY_MINT=${riskyMint}`)
  log(`pool ${poolPda} reserves: ${reserveIn} -> ${reserveOut}, expected out ≈ ${out}, minOut ${minOut}`)

  // Ensure the escrow + vault dest ATAs exist (agent-funded prep tx).
  const [escrowInfo, destInfo] = await Promise.all([
    rpc.getAccountInfo(escrowAta as never, { encoding: 'base64' }).send(),
    rpc.getAccountInfo(vaultDestAta as never, { encoding: 'base64' }).send(),
  ])
  const prep: Instruction[] = []
  if (!escrowInfo.value) prep.push(buildCreateAtaInstruction({ payer: agentAddress, ata: escrowAta, owner: agentAddress, mint: quoteMint }))
  if (!destInfo.value) prep.push(buildCreateAtaInstruction({ payer: agentAddress, ata: vaultDestAta, owner: vaultPda as string, mint: targetMint }))
  if (prep.length > 0) {
    const { value: bh } = await rpc.getLatestBlockhash().send()
    let msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(agent, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
    for (const ix of prep) msg = appendTransactionMessageInstruction(ix, msg) as typeof msg
    const tx = await signTransactionMessageWithSigners(msg as never)
    await sendAndConfirm(tx as never, { commitment: 'confirmed' })
    log('prep: escrow/dest ATAs created')
  }

  // 94-byte RiskAttestation signed by the REAL oracle key.
  const now = Math.floor(Date.now() / 1000)
  const expiresAtTs = now + 25
  const attestation = new Uint8Array(94)
  const view = new DataView(attestation.buffer)
  attestation.set(base58Decode(vaultPda), 0)
  attestation.set(base58Decode(targetMint), 32)
  view.setBigUint64(64, 1_000_000n, true) // $1.00
  view.setBigUint64(72, 25_000_000_000n, true) // $25,000 liquidity
  view.setUint16(80, 4_000, true) // 40% top-10
  view.setUint8(82, 0) // clean flags
  view.setBigInt64(83, BigInt(expiresAtTs), true)
  const attSignature = await signBytes(oracleKeypair.secretKey.slice(0, 32) as never, attestation).catch(async () => {
    // tweetnacl path (kit signBytes needs a CryptoKey) — use nacl detached.
    return nacl.sign.detached(attestation, oracleKeypair.secretKey)
  })

  const instructions: Instruction[] = [
    buildEd25519SigVerifyInstruction({ signature: attSignature, publicKey: oracleKeypair.publicKey, message: attestation }),
    getBeginGuardedSwapInstruction({
      executor: agent,
      vault: vaultPda as never,
      vaultQuoteAta: vaultQuoteAta as never,
      executorQuoteAta: escrowAta as never,
      vaultDestAta: vaultDestAta as never,
      targetMint: targetMint as never,
      amountIn,
      minOut,
      nonce: BigInt(nonce),
      expiresAtTs: BigInt(expiresAtTs + 35),
      mode: 0,
    }),
    getSwapInstruction({
      user: agent,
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
      executor: agent,
      vault: vaultPda as never,
      vaultDestAta: vaultDestAta as never,
      executorQuoteAta: escrowAta as never,
    }),
  ]

  const { value: bh } = await rpc.getLatestBlockhash().send()
  let message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(agent, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
  ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
  for (const ix of instructions) message = appendTransactionMessageInstruction(ix, message) as typeof message
  const tx = await signTransactionMessageWithSigners(message as never)
  try {
    await sendAndConfirm(tx as never, { commitment: 'confirmed' })
    const sig = getSignatureFromTransaction(tx)
    log(`✅ flash-guard swap CONFIRMED on devnet: ${sig}`)
    log(`   https://explorer.solana.com/tx/${sig}?cluster=devnet`)
    const dest = await rpc.getAccountInfo(vaultDestAta as never, { encoding: 'base64' }).send()
    const destAmount = dest.value ? Buffer.from(dest.value.data[0], 'base64').readBigUInt64LE(64) : 0n
    log(`   vault dest balance: ${destAmount} (>= minOut ${minOut})`)
    const escrowAfter = await rpc.getAccountInfo(escrowAta as never, { encoding: 'base64' }).send()
    const escrowAmount = escrowAfter.value ? Buffer.from(escrowAfter.value.data[0], 'base64').readBigUInt64LE(64) : 0n
    log(`   escrow after: ${escrowAmount} (0 = no skim possible)`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/0x1780|HardwareBiometricRequired/.test(message)) {
      log('🛡️ vault BLOCKED the swap with HardwareBiometricRequired (firewall works on devnet)')
    } else {
      throw error
    }
  }
}

main().catch((error) => {
  console.error(`verify failed: ${error instanceof Error ? error.message : error}`)
  if (error instanceof Error && error.stack) console.error(error.stack.split('\n').slice(1, 14).join('\n'))
  process.exit(1)
})
void lamports
void getBase64EncodedWireTransaction
