/**
 * Full setup replicator — finds exactly which setup instruction fails with
 * "Cross-program invocation with unauthorized signer" on the live validator.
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
  getUtf8Encoder,
  lamports,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit'
import {
  findPoolPda,
  findReserveAPda,
  findReserveBPda,
  findVaultPda,
  getFaucetAirdropInstruction,
  getInitFaucetMintInstruction,
  getInitPoolInstruction,
  getInitializeVaultInstruction,
  getDepositQuoteInstruction,
} from '../src'
import { base58ToBytes, buildCreateAtaInstruction } from './precompiles'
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

async function send(instructions: Instruction[]): Promise<string> {
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send()
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    ...instructions.map((ix) => (m: Parameters<typeof appendTransactionMessageInstruction>[1]) => appendTransactionMessageInstruction(ix, m)),
  )
  // Simulate first so failures print the REAL program logs.
  const sim = await rpc
    .simulateTransaction(
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@solana/kit').getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(message)),
      { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true },
    )
    .send()
  if (sim.value.err) {
    console.error('SIMULATION LOGS:', JSON.stringify(sim.value.logs))
    console.error('SIMULATION ERR:', JSON.stringify(sim.value.err, (_k, v) => (typeof v === 'bigint' ? String(v) : v)))
    throw new Error('Simulation failed — see logs above')
  }
  await sendAndConfirm(await signTransactionMessageWithSigners(message), { commitment: 'confirmed' })
  return 'ok'
}

async function main() {
  const airdrop = airdropFactory({ rpc, rpcSubscriptions })
  payer = await generateKeyPairSigner()
  await airdrop({ commitment: 'confirmed', lamports: lamports(50_000_000_000n), recipientAddress: payer.address })
  const owner = await generateKeyPairSigner()
  await airdrop({ commitment: 'confirmed', lamports: lamports(50_000_000_000n), recipientAddress: owner.address })
  const agent = await generateKeyPairSigner()
  await airdrop({ commitment: 'confirmed', lamports: lamports(10_000_000_000n), recipientAddress: agent.address })

  const safeMint = await generateKeyPairSigner()
  const riskyMint = await generateKeyPairSigner()
  const safeFaucetPda = (await findFaucetPda(0))[0]
  const riskyFaucetPda = (await findFaucetPda(1))[0]

  console.log('STEP 1: init faucet mints (both in one tx)')
  await send([
    getInitFaucetMintInstruction({ payer, faucetAuthority: safeFaucetPda, mint: safeMint, kind: 0, decimals: 6, cap: 1_000_000_000_000n }),
    getInitFaucetMintInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: riskyMint, kind: 1, decimals: 9, cap: 1_000_000_000_000n }),
  ])
  console.log('OK')

  console.log('STEP 2: owner airdrops (one tx)')
  const ownerQuoteAta = (await findAtaAddress(owner.address, safeMint.address))[0]
  const ownerRiskyAta = (await findAtaAddress(owner.address, riskyMint.address))[0]
  await send([
    getFaucetAirdropInstruction({ payer, faucetAuthority: safeFaucetPda, mint: { address: safeMint.address, role: 1 }, recipientAta: ownerQuoteAta, recipient: owner.address, amount: 100_000_000n }),
    getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: { address: riskyMint.address, role: 1 }, recipientAta: ownerRiskyAta, recipient: owner.address, amount: 100_000_000n }),
  ])
  console.log('OK')

  console.log('STEP 3: payer airdrops for pool liquidity (one tx)')
  const payerSafeAta = (await findAtaAddress(payer.address, safeMint.address))[0]
  const payerRiskyAta = (await findAtaAddress(payer.address, riskyMint.address))[0]
  await send([
    getFaucetAirdropInstruction({ payer, faucetAuthority: safeFaucetPda, mint: { address: safeMint.address, role: 1 }, recipientAta: payerSafeAta, recipient: payer.address, amount: 500_000_000n }),
    getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: { address: riskyMint.address, role: 1 }, recipientAta: payerRiskyAta, recipient: payer.address, amount: 500_000_000_000n }),
  ])
  console.log('OK')

  console.log('STEP 4: init pool (one tx)')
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
  console.log('OK')

  console.log('STEP 5: initialize vault + deposit (one tx)')
  const hardware = generateP256Keypair()
  const oracleKeypair = await generateKeyPair()
  const oracleSigner = await createSignerFromKeyPair(oracleKeypair)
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
  console.log('OK')

  console.log('STEP 6: agent escrow ATA create (one tx)')
  const agentQuoteEscrowAta = (await findAtaAddress(agent.address, safeMint.address))[0]
  await send([buildCreateAtaInstruction({ payer: agent, ata: agentQuoteEscrowAta, owner: agent.address, mint: safeMint.address })])
  console.log('OK')
  console.log('ALL SETUP PASSED', { oraclePubBytes: base58ToBytes(oracleSigner.address).length })
}

main().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  if (e instanceof Error && 'context' in e) console.error('context:', JSON.stringify((e as { context: unknown }).context))
  process.exit(1)
})
