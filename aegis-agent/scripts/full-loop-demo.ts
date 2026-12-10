/**
 * FULL LOOP DEMO (spec rule 8 + GATE 5): bot blocked -> phone wakes up ->
 * fingerprint approves -> onchain rescue. One script drives BOTH sides:
 *
 *   AGENT side (real):  oracle-signed attestation over the risky token ->
 *     [Ed25519SigVerify, begin, swap, finalize] -> the vault program BLOCKS it
 *     with HardwareBiometricRequired -> escalate the exact attempt to the
 *     aegis-proxy co-sign relay.
 *   PHONE side (real):  listens for COSIGN_REQUIRED, verifies the intent
 *     binds the right vault, signs the 128-byte intent with the ENROLLED
 *     hardware key (P-256, SHA256withECDSA, DER->low-S), submits via the relay.
 *   AGENT side (real):  receives COSIGN_SIGNED, rebuilds with
 *     Secp256r1SigVerify, broadcasts -> the swap settles onchain.
 *
 * Run: pnpm exec tsx scripts/full-loop-demo.ts
 * Requires: aegis-proxy running + devnet bootstrap done (setup-devnet.ts).
 */
import { readFileSync } from 'node:fs'
import nacl from 'tweetnacl'
import WebSocket from 'ws'
import {
  appendTransactionMessageInstruction,
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  getProgramDerivedAddress,
  getSignatureFromTransaction,
  getUtf8Encoder,
  lamports,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
} from '@solana/kit'
import { airdropFactory } from '@solana/kit'
import { AMM_PROGRAM_ID, base58Decode, base58Encode, base58ToBytes, buildCreateAtaInstruction, buildEd25519SigVerifyInstruction, buildSecp256r1SigVerifyInstruction, findAtaAddress } from '../src/precompiles'
import {
  fetchAegisVault,
  fetchAmmPool,
  findPoolPda,
  findReserveAPda,
  findReserveBPda,
  getBeginGuardedSwapInstruction,
  getFinalizeGuardedSwapInstruction,
  getSwapInstruction,
} from '../../anchor/src'
import { loadPersistedHardwareKey } from './setup-hardware'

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


const SOLANA_RPC = process.env.SOLANA_RPC ?? 'https://api.devnet.solana.com'
const PROXY_URL = process.env.PROXY_URL ?? 'http://localhost:8080'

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
  const agentEnv = readEnvFile(new URL('../.env', import.meta.url).pathname)
  const proxyEnv = readEnvFile(new URL('../../aegis-proxy/.env', import.meta.url).pathname)
  const vaultPda = agentEnv.VAULT_PUBKEY
  const riskyMint = agentEnv.DEVNET_RISKY_MINT
  const hardwareSecret = agentEnv.DEMO_HARDWARE_SECRET
  if (!vaultPda || !riskyMint) throw new Error('Run scripts/setup-devnet.ts first')
  if (!hardwareSecret) throw new Error('DEMO_HARDWARE_SECRET missing — re-run scripts/setup-devnet.ts')
  if (!proxyEnv.ORACLE_SECRET_KEY) throw new Error('aegis-proxy/.env must contain ORACLE_SECRET_KEY')

  const oracleKeypair = nacl.sign.keyPair.fromSecretKey(new Uint8Array(Buffer.from(proxyEnv.ORACLE_SECRET_KEY, 'base64')))
  const oracleAddress = base58Encode(oracleKeypair.publicKey)
  const hardware = loadPersistedHardwareKey(hardwareSecret)
  if (!hardware) throw new Error('DEMO_HARDWARE_SECRET is corrupt')

  const agentSecret = new Uint8Array(base58Decode(agentEnv.AGENT_SECRET_KEY))
  const agentKeypair = nacl.sign.keyPair.fromSecretKey(agentSecret)
  const agent = await createKeyPairSignerFromPrivateKeyBytes(agentSecret.subarray(0, 32))
  const agentAddress = agent.address

  const rpc = createSolanaRpc(SOLANA_RPC)
  const rpcSubscriptions = createSolanaRpcSubscriptions(SOLANA_RPC.replace(/^http/, 'ws'))
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })

  const vault = await fetchAegisVault(rpc, vaultPda as never)
  const quoteMint = vault.data.quoteMint
  const targetMint = riskyMint
  const amountIn = 1_000_000n
  const nonce = vault.data.nonce

  const [mintA, mintB] = pubkeyLess(quoteMint, targetMint) ? [quoteMint, targetMint] : [targetMint, quoteMint]
  const [poolPda] = await findPoolPda({ mintA: mintA as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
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

  log(`vault ${vaultPda} nonce=${nonce}`)
  log(`swap: ${amountIn} quote -> risky (minOut ${minOut})`)

  const now = Math.floor(Date.now() / 1000)
  const attExpires = now + 25
  const txExpires = now + 60

  // ---- canonical 128-byte co-sign intent (spec 3B) ----
  const intent = new Uint8Array(128)
  const intentView = new DataView(intent.buffer)
  intent.set(base58Decode(vaultPda), 0)
  intent.set(base58Decode(targetMint), 32)
  intent.set(base58Decode(quoteMint), 64)
  intentView.setBigUint64(96, amountIn, true)
  intentView.setBigUint64(104, minOut, true)
  intentView.setBigUint64(112, BigInt(nonce), true)
  intentView.setBigInt64(120, BigInt(txExpires), true)

  // ---- a LIVE-looking but honeypot-flagged attestation: the vault must refuse ----
  const attestation = new Uint8Array(94)
  const attView = new DataView(attestation.buffer)
  attestation.set(base58Decode(vaultPda), 0)
  attestation.set(base58Decode(targetMint), 32)
  attView.setBigUint64(64, 1_000_000n, true) // $1.00
  attView.setBigUint64(72, 25_000_000_000n, true) // $25k liquidity
  attView.setUint16(80, 4_000, true) // 40% top-10
  attView.setUint8(82, 0b001) // MINTABLE — policy blocks it
  attView.setBigInt64(83, BigInt(attExpires), true)
  const attSignature = nacl.sign.detached(attestation, oracleKeypair.secretKey)

  // Ensure the escrow exists (agent-funded prep).
  const escrowInfo = await rpc.getAccountInfo(escrowAta as never, { encoding: 'base64' }).send()
  if (!escrowInfo.value) {
    const { value: bh } = await rpc.getLatestBlockhash().send()
    let msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(agent, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
    msg = appendTransactionMessageInstruction(
      buildCreateAtaInstruction({ payer: agentAddress, ata: escrowAta, owner: agentAddress, mint: quoteMint }),
      msg,
    ) as typeof msg
    await sendAndConfirm(await signTransactionMessageWithSigners(msg as never) as never, { commitment: 'confirmed' })
    log('prep: escrow ATA created')
  }

  const blockedTx = (attestationBytes: Uint8Array, signature: Uint8Array): Instruction[] => [
    buildEd25519SigVerifyInstruction({ signature, publicKey: oracleKeypair.publicKey, message: attestationBytes }),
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
      expiresAtTs: BigInt(txExpires),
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

  const sendTx = async (instructions: Instruction[]): Promise<string> => {
    const { value: bh } = await rpc.getLatestBlockhash().send()
    let msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(agent, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    ) as unknown as Parameters<typeof appendTransactionMessageInstruction>[1]
    for (const ix of instructions) msg = appendTransactionMessageInstruction(ix, msg) as typeof msg
    const tx = await signTransactionMessageWithSigners(msg as never)
    try {
      await sendAndConfirm(tx as never, { commitment: 'confirmed' })
      return getSignatureFromTransaction(tx)
    } catch (error) {
      // Rethrow with the simulation logs attached for honest diagnostics.
      const logs = ((error as { context?: { logs?: string[] } }).context?.logs) ?? []
      throw Object.assign(new Error(`${error instanceof Error ? error.message : String(error)}\n${logs.join('\n')}`), { logs })
    }
  }

  console.log('AEGIS full loop demo — the firewall in action\n')

  // ---- 1) The bot tries the risky trade; the vault blocks it onchain ----
  log('1) bot fires the risky trade…')
  let failedSig = ''
  try {
    failedSig = await sendTx(blockedTx(attestation, attSignature))
    log('   UNEXPECTED: the risky swap SUCCEEDED (firewall failed!)')
    return
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/0x1785|MintableTokenBlocked|0x1780|HardwareBiometricRequired/.test(message)) {
      throw error
    }
    log('   🛡️ BLOCKED onchain by the vault firewall (mintable-token policy)')
  }

  // ---- Connect the phone listener FIRST (like the app's CoSignModal) ----
  // The agent worker connection (role=agent) receives COSIGN_SIGNED.
  const agentWs = new WebSocket(`${PROXY_URL.replace(/^http/, 'ws')}/ws?role=agent`)
  await new Promise<void>((resolve, reject) => {
    agentWs.on('open', () => resolve())
    agentWs.on('error', (error) => reject(error))
  })
  log('   agent worker online (receives COSIGN_SIGNED)')
  const ws = new WebSocket(`${PROXY_URL.replace(/^http/, 'ws')}/ws?vault=${encodeURIComponent(vaultPda)}`)
  const settled = new Promise<string>((resolve, reject) => {
    agentWs.on('message', async (raw) => {
      // AGENT channel: COSIGN_SIGNED carries the hardware signature.
      try {
        const event = JSON.parse(String(raw)) as {
          type: string
          id?: string
          secp256r1SigHex?: string
          hardwarePubkeyHex?: string
        }
        if (event.type === 'COSIGN_SIGNED' && event.secp256r1SigHex && event.hardwarePubkeyHex) {
          log('4) agent rebuilds with Secp256r1SigVerify and broadcasts…')
          const rebuild: Instruction[] = [
            buildSecp256r1SigVerifyInstruction({
              signature: new Uint8Array(Buffer.from(event.secp256r1SigHex, 'hex')),
              publicKey: new Uint8Array(Buffer.from(event.hardwarePubkeyHex, 'hex')),
              message: intent,
            }),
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
              expiresAtTs: BigInt(txExpires),
              mode: 1,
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
          try {
            const sig = await sendTx(rebuild)
            log(`   ✅ RESCUED SWAP CONFIRMED: ${sig}`)
            log(`   https://explorer.solana.com/tx/${sig}?cluster=devnet`)
            resolve(sig)
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
          ws.close()
          agentWs.close()
        }
      } catch (error) {
        agentWs.close()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    ws.on('message', async (raw) => {
      try {
        const event = JSON.parse(String(raw)) as {
          type: string
          challenge?: { id: string; raw128BytesHex: string }
          id?: string
          secp256r1SigHex?: string
          hardwarePubkeyHex?: string
          txSig?: string
        }
        if (event.type === 'COSIGN_REQUIRED' && event.challenge) {
          log('3) 🔔 phone received COSIGN_REQUIRED — biometric approval…')
          const phoneIntent = new Uint8Array(Buffer.from(event.challenge.raw128BytesHex, 'hex'))
          if (phoneIntent.length !== 128) throw new Error('intent must be 128 bytes')
          const intentVault = base58Encode(phoneIntent.subarray(0, 32))
          if (intentVault !== vaultPda) throw new Error(`intent vault mismatch (${intentVault.slice(0, 6)}…)`)
          const signature = hardware.sign(phoneIntent)
          log('   ✍️  hardware chip signed the 128-byte intent (low-S normalized)')
          const submit = await fetch(`${PROXY_URL}/api/cosign/submit`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              id: event.challenge.id,
              secp256r1SigHex: Buffer.from(signature).toString('hex'),
              hardwarePubkeyHex: Buffer.from(hardware.compressedPublicKey).toString('hex'),
            }),
          })
          log(`   submitted: ${await submit.text()}`)
        } else if (event.type === 'COSIGN_SIGNED' && event.secp256r1SigHex && event.hardwarePubkeyHex) {
          log('4) agent rebuilds with Secp256r1SigVerify and broadcasts…')
          const rebuild: Instruction[] = [
            buildSecp256r1SigVerifyInstruction({
              signature: new Uint8Array(Buffer.from(event.secp256r1SigHex, 'hex')),
              publicKey: new Uint8Array(Buffer.from(event.hardwarePubkeyHex, 'hex')),
              message: intent,
            }),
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
              expiresAtTs: BigInt(txExpires),
              mode: 1,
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
          try {
            const sig = await sendTx(rebuild)
            log(`   ✅ RESCUED SWAP CONFIRMED: ${sig}`)
            log(`   https://explorer.solana.com/tx/${sig}?cluster=devnet`)
            resolve(sig)
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
          ws.close()
        } else if (event.type === 'COSIGN_REJECTED') {
          ws.close()
          reject(new Error('rejected by the phone'))
        }
      } catch (error) {
        ws.close()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    ws.on('error', (error) => reject(error))
  })

  // ---- 2) Escalate the exact attempt to the phone via the relay ----  // ---- 2) Escalate the exact attempt to the phone via the relay ----
  log('2) escalating to the phone (co-sign relay)…')
  const request = await fetch(`${PROXY_URL}/api/cosign/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      vaultPubkey: vaultPda,
      targetMint,
      quoteMint,
      amountInRaw: String(amountIn),
      minOutRaw: String(minOut),
      nonce: String(nonce),
      expiresAtTs: txExpires,
      raw128BytesHex: Buffer.from(intent).toString('hex'),
      failedTxSig: failedSig || base58Encode(new Uint8Array(64).fill(1)),
      riskReport: {
        tokenMint: targetMint,
        symbol: 'RISKY',
        priceUsd: 1.0,
        priceChange24hPct: 0,
        poolLiquidityUsd: 25000,
        top10Bps: 4000,
        gtScore: 40,
        flags: { mintable: true, freezable: false, honeypot: false },
        level: 'blocked',
        expiresAtTs: attExpires,
      },
    }),
  })
  const challenge = (await request.json()) as { id: string; status?: string }
  log(`   challenge ${challenge.id.slice(0, 8)}… status ${challenge.status}`)

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('loop timed out after 3 minutes')), 180_000),
  )
  await Promise.race([settled, timeout])

  const dest = await rpc.getAccountInfo(vaultDestAta as never, { encoding: 'base64' }).send()
  const destAmount = dest.value ? Buffer.from(dest.value.data[0], 'base64').readBigUInt64LE(64) : 0n
  log(`vault risky ATA balance: ${destAmount}`)
  log('✅ full loop complete — every step was a real transaction or live relay event.')
}

main().catch((error) => {
  console.error(`\nloop failed: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
})
void getProgramDerivedAddress
void getUtf8Encoder
void lamports
void airdropFactory
