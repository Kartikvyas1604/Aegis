/**
 * End-to-end flash-guard debug: runs the full setup + a REAL autonomous
 * swap against the local validator, printing program logs on failure.
 */
import {
  appendTransactionMessageInstruction,
  airdropFactory,
  createSignerFromKeyPair,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPair,
  generateKeyPairSigner,
  getAddressEncoder,
  getProgramDerivedAddress,
  getSignatureFromTransaction,
  getUtf8Encoder,
  lamports,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit'
import {
  fetchAegisVault,
  fetchAmmPool,
  findPoolPda,
  findReserveAPda,
  findReserveBPda,
  findVaultPda,
  getBeginGuardedSwapInstruction,
  getDepositQuoteInstruction,
  getFaucetAirdropInstruction,
  getFinalizeGuardedSwapInstruction,
  getInitializeVaultInstruction,
  getInitFaucetMintInstruction,
  getInitPoolInstruction,
  getSwapInstruction,
} from '../src'
import { base58ToBytes, buildCreateAtaInstruction, buildEd25519SigVerifyInstruction } from './precompiles'
import { generateP256Keypair } from './p256'

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const AMM_PROGRAM = 'DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe'

const rpc = createSolanaRpc('http://localhost:8899')
const rpcSubscriptions = createSolanaRpcSubscriptions('ws://localhost:8900')
const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })

let payer: KeyPairSigner

async function findAtaAddress(owner: string, mint: string): Promise<[string, number]> {
  return getProgramDerivedAddress({
    programAddress: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' as never,
    seeds: [
      getAddressEncoder().encode(owner as never),
      getAddressEncoder().encode(TOKEN_PROGRAM as never),
      getAddressEncoder().encode(mint as never),
    ],
  })
}

async function findFaucetPda(kind: number): Promise<[string, number]> {
  return getProgramDerivedAddress({
    programAddress: AMM_PROGRAM as never,
    seeds: [getUtf8Encoder().encode('faucet'), new Uint8Array([kind])],
  })
}

async function send(instructions: Instruction[]): Promise<void> {
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send()
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    ...instructions.map((ix) => (m: Parameters<typeof appendTransactionMessageInstruction>[1]) => appendTransactionMessageInstruction(ix, m)),
  )
  const sim = await rpc
    .simulateTransaction(
      require('@solana/kit').getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(message)),
      { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true },
    )
    .send()
  if (sim.value.err) {
    console.error('SIMULATION LOGS:', JSON.stringify(sim.value.logs))
    throw new Error('Simulation failed — see logs above')
  }
  await sendAndConfirm(await signTransactionMessageWithSigners(message), { commitment: 'confirmed' })
}

function tokenBalance(data: string): { amount: bigint; owner: string } {
  const raw = Buffer.from(data, 'base64')
  return { amount: raw.readBigUInt64LE(64), owner: base58(raw.subarray(32, 64)) }
}

function base58(bytes: Uint8Array): string {
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const map: Record<string, number> = {}
  for (let i = 0; i < ALPHABET.length; i++) map[ALPHABET[i]] = i
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8
      digits[i] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }
  let out = ''
  for (const byte of bytes) {
    if (byte === 0) out += '1'
    else break
  }
  for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i]]
  return out
}

async function main() {
  const airdrop = airdropFactory({ rpc, rpcSubscriptions })
  payer = await generateKeyPairSigner()
  await airdrop({ commitment: 'confirmed', lamports: lamports(50_000_000_000n), recipientAddress: payer.address })
  const owner = await generateKeyPairSigner()
  await airdrop({ commitment: 'confirmed', lamports: lamports(50_000_000_000n), recipientAddress: owner.address })
  const agent = await generateKeyPairSigner()
  await airdrop({ commitment: 'confirmed', lamports: lamports(10_000_000_000n), recipientAddress: agent.address })

  const oracleKeypair = await generateKeyPair()
  const oracleSigner = await createSignerFromKeyPair(oracleKeypair)
  const oracleBytes = base58ToBytes(oracleSigner.address)
  const hardware = generateP256Keypair()

  const safeMint = await generateKeyPairSigner()
  const riskyMint = await generateKeyPairSigner()
  const safeFaucetPda = (await findFaucetPda(0))[0]
  const riskyFaucetPda = (await findFaucetPda(1))[0]
  await send([
    getInitFaucetMintInstruction({ payer, faucetAuthority: safeFaucetPda, mint: safeMint, kind: 0, decimals: 6, cap: 1_000_000_000_000n }),
    getInitFaucetMintInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: riskyMint, kind: 1, decimals: 9, cap: 1_000_000_000_000n }),
  ])

  const ownerQuoteAta = (await findAtaAddress(owner.address, safeMint.address))[0]
  const ownerRiskyAta = (await findAtaAddress(owner.address, riskyMint.address))[0]
  await send([
    getFaucetAirdropInstruction({ payer, faucetAuthority: safeFaucetPda, mint: { address: safeMint.address, role: 1 }, recipientAta: ownerQuoteAta, recipient: owner.address, amount: 100_000_000n }),
    getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: { address: riskyMint.address, role: 1 }, recipientAta: ownerRiskyAta, recipient: owner.address, amount: 100_000_000n }),
  ])

  const payerSafeAta = (await findAtaAddress(payer.address, safeMint.address))[0]
  const payerRiskyAta = (await findAtaAddress(payer.address, riskyMint.address))[0]
  await send([
    getFaucetAirdropInstruction({ payer, faucetAuthority: safeFaucetPda, mint: { address: safeMint.address, role: 1 }, recipientAta: payerSafeAta, recipient: payer.address, amount: 500_000_000n }),
    getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: { address: riskyMint.address, role: 1 }, recipientAta: payerRiskyAta, recipient: payer.address, amount: 500_000_000_000n }),
  ])

  const [mintA, mintB] = safeMint.address < riskyMint.address ? [safeMint.address, riskyMint.address] : [riskyMint.address, safeMint.address]
  const direction: 0 | 1 = safeMint.address < riskyMint.address ? 0 : 1
  const [pool] = await findPoolPda({ mintA, mintB })
  const [reserveA] = await findReserveAPda({ pool, mintA })
  const [reserveB] = await findReserveBPda({ pool, mintB })
  await send([
    getInitPoolInstruction({
      provider: payer,
      pool,
      mintA,
      mintB,
      reserveA,
      reserveB,
      providerAtaA: direction === 0 ? payerSafeAta : payerRiskyAta,
      providerAtaB: direction === 0 ? payerRiskyAta : payerSafeAta,
      initAmountA: direction === 0 ? 50_000_000n : 50_000_000_000n,
      initAmountB: direction === 0 ? 50_000_000_000n : 50_000_000n,
    }),
  ])

  const [vault] = await findVaultPda({ owner: owner.address })
  const vaultQuoteAta = (await findAtaAddress(vault, safeMint.address))[0]
  const vaultDestRiskyAta = (await findAtaAddress(vault, riskyMint.address))[0]
  await send([
    getInitializeVaultInstruction({
      owner,
      vault,
      quoteMint: safeMint.address,
      vaultQuoteAta,
      hardwarePubkey: hardware.compressedPublicKey,
      attestationOracle: oracleSigner.address,
      hardCapQuotePerHour: 5_000_000n,
      maxAutonomousUsdPerHourE6: 50_000_000n,
      minPoolLiquidityUsdE6: 1_000_000n,
      maxTop10HolderBps: 8_000,
      blockMintable: true,
      blockFreezable: true,
    }),
    getDepositQuoteInstruction({ owner, vault, vaultQuoteAta, ownerQuoteAta, amount: 10_000_000n }),
    getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: { address: riskyMint.address, role: 1 }, recipientAta: vaultDestRiskyAta, recipient: vault, amount: 1n }),
  ])

  const agentQuoteEscrowAta = (await findAtaAddress(agent.address, safeMint.address))[0]
  await send([buildCreateAtaInstruction({ payer: agent, ata: agentQuoteEscrowAta, owner: agent.address, mint: safeMint.address })])
  console.log('setup complete')

  // ---- THE FLASH-GUARD SWAP ----
  const amountIn = 1_000_000n
  const poolData = await fetchAmmPool(rpc, pool)
  const reserveIn = direction === 0 ? poolData.data.reserveA : poolData.data.reserveB
  const reserveOut = direction === 0 ? poolData.data.reserveB : poolData.data.reserveA
  const amountInEff = amountIn * 9_970n
  const out = (reserveOut * amountInEff) / (reserveIn * 10_000n + amountInEff)
  const minOut = (out * 99n) / 100n
  console.log('expected out:', out, 'minOut:', minOut)

  const clockInfo = await rpc.getAccountInfo('SysvarC1ock11111111111111111111111111111111' as never, { encoding: 'base64' }).send()
  const now = Number(Buffer.from(clockInfo.value?.data[0] ?? '', 'base64').readBigInt64LE(32))
  const expires = BigInt(now) + 60n

  // 94-byte attestation signed by the oracle.
  const attestation = new Uint8Array(94)
  const view = new DataView(attestation.buffer)
  attestation.set(getAddressEncoder().encode(vault as never), 0)
  attestation.set(getAddressEncoder().encode(riskyMint.address as never), 32)
  view.setBigUint64(64, 1_000_000n, true) // $1.00
  view.setBigUint64(72, 25_000_000_000n, true) // $25k liquidity
  view.setUint16(80, 4_000, true) // 40% top10
  view.setUint8(82, 0) // clean flags
  view.setBigInt64(83, expires, true)
  const attSig = await signBytes(oracleKeypair.privateKey, attestation)

  const guarded: Instruction[] = [
    buildEd25519SigVerifyInstruction({ signature: attSig, publicKey: oracleBytes, message: attestation }),
    getBeginGuardedSwapInstruction({
      executor: agent,
      vault,
      vaultQuoteAta,
      executorQuoteAta: agentQuoteEscrowAta,
      vaultDestAta: vaultDestRiskyAta,
      targetMint: riskyMint.address,
      amountIn,
      minOut,
      nonce: 0n,
      expiresAtTs: expires,
      mode: 0,
    }),
    getSwapInstruction({
      user: agent,
      pool,
      userInAta: agentQuoteEscrowAta,
      userOutAta: vaultDestRiskyAta,
      reserveInAta: direction === 0 ? reserveA : reserveB,
      reserveOutAta: direction === 0 ? reserveB : reserveA,
      direction,
      amountIn,
      minOut,
    }),
    getFinalizeGuardedSwapInstruction({
      executor: agent,
      vault,
      vaultDestAta: vaultDestRiskyAta,
      executorQuoteAta: agentQuoteEscrowAta,
    }),
  ]

  const { value: bh } = await rpc.getLatestBlockhash().send()
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(agent, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    ...guarded.map((ix) => (m: Parameters<typeof appendTransactionMessageInstruction>[1]) => appendTransactionMessageInstruction(ix, m)),
  )
  const signed = await signTransactionMessageWithSigners(message); const { getBase64EncodedWireTransaction } = require('@solana/kit'); const wire = getBase64EncodedWireTransaction(signed); console.log('wire bytes:', Buffer.from(wire, 'base64').length); 
  const sim = await rpc.simulateTransaction(wire, {
    encoding: 'base64',
    sigVerify: false,
    replaceRecentBlockhash: true,
  }).send()
  if (sim.value.err) {
    console.error('GUARD SIM LOGS:', JSON.stringify(sim.value.logs, null, 2)); console.error('GUARD SIM ERR:', JSON.stringify(sim.value.err, (_k, v) => (typeof v === 'bigint' ? String(v) : v)))
    throw new Error('Guarded swap simulation failed')
  }
  await sendAndConfirm(signed, { commitment: 'confirmed' })
  console.log('SWAP CONFIRMED:', getSignatureFromTransaction(signed))

  const info = await rpc.getAccountInfo(vaultDestRiskyAta, { encoding: 'base64' }).send()
  const dest = tokenBalance(info.value!.data[0])
  console.log('vault dest risky ATA balance:', dest.amount)
  expect(dest.amount >= minOut, 'dest >= minOut')

  const escrowInfo = await rpc.getAccountInfo(agentQuoteEscrowAta, { encoding: 'base64' }).send()
  console.log('escrow balance:', tokenBalance(escrowInfo.value!.data[0]).amount)
  expect(tokenBalance(escrowInfo.value!.data[0]).amount === 0n, 'escrow empty')

  const vaultData = await fetchAegisVault(rpc, vault)
  console.log('vault nonce:', vaultData.data.nonce, 'spentInWindow:', vaultData.data.spentInWindowQuote)
  console.log('ALL GUARD CHECKS PASSED')
}

function expect(condition: boolean, message: string) {
  if (!condition) throw new Error(`EXPECTATION FAILED: ${message}`)
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e); console.error(e instanceof Error ? e.stack : '')
  if (e instanceof Error && 'context' in e) console.error('context:', JSON.stringify((e as { context: unknown }).context))
  process.exit(1)
})
