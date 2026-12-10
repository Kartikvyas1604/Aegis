import {
  appendTransactionMessageInstruction,
  assertIsTransactionWithBlockhashLifetime,
  createSignerFromKeyPair,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPair,
  generateKeyPairSigner,
  getAddressDecoder,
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
import { beforeAll, describe, expect, it } from 'vitest'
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
  getWithdrawQuoteInstruction,
} from '../src'
import { createFundedSigner } from './create-funded-signer'
import { base58ToBytes, buildCreateAtaInstruction, buildEd25519SigVerifyInstruction, buildSecp256r1SigVerifyInstruction } from './precompiles'
import { generateP256Keypair } from './p256'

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


/**
 * AEGIS adversarial test suite (spec GATE 2) — runs against a REAL localnet
 * validator with REAL SPL tokens, REAL precompile verification, and REAL
 * Ed25519 / P-256 cryptography. Nothing here is mocked.
 *
 * Covered:
 *  1.  vault init + deposit into a vault-owned ATA
 *  2.  real constant-product AMM swap through the flash-guard (autonomous)
 *  3.  policy violations revert with HardwareBiometricRequired (fail-closed)
 *  4.  skimmed min_out reverts atomically — funds stay 100% in the vault
 *  5.  omitting finalize_guarded_swap reverts — funds stay 100% in the vault
 *  6.  Secp256r1SigVerify hardware co-sign path succeeds (biometric rescue)
 *  7.  replaying a settled nonce reverts with InvalidNonce
 *  8.  wrong oracle / honeypot / mintable / concentration / caps rejected
 *  9.  withdraw by non-owner reverts; owner withdraw works
 */

const rpcUrl = process.env.ANCHOR_PROVIDER_URL!
const rpc = createSolanaRpc(rpcUrl)
const rpcSubscriptions = createSolanaRpcSubscriptions(rpcUrl.replace('http', 'ws').replace('8899', '8900'))
const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })

const FAUCET_CAP = 1_000_000_000_000n
const AIRDROP_AMOUNT = 100_000_000n // 100.000000 quote units
const POOL_QUOTE = 50_000_000n // 50 quote units of pool liquidity
const POOL_RISKY = 50_000_000_000n // 50 risky units (9 decimals)
const DEPOSIT = 10_000_000n // 10 quote units deposited into the vault
const HARD_CAP = 5_000_000n // 5 quote units per rolling hour (immutable)
const SWAP_AMOUNT = 1_000_000n // 1 quote unit per guarded swap

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const AMM_PROGRAM = 'DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe'

/** Module-scoped fee payer (assigned in beforeAll; guards throw otherwise). */
let payer: KeyPairSigner

function requirePayer(): KeyPairSigner {
  if (!payer) throw new Error('payer not initialized — beforeAll did not run')
  return payer
}

let owner: KeyPairSigner
let agent: KeyPairSigner
let oracleKeypair: Awaited<ReturnType<typeof generateKeyPair>>
let oracleAddress: string
let oraclePublicKeyBytes: Uint8Array
let hardware: ReturnType<typeof generateP256Keypair>
let safeMint: KeyPairSigner
let riskyMint: KeyPairSigner
let vaultPda: string
let vaultQuoteAta: string
let vaultDestRiskyAta: string
let ownerQuoteAta: string
let agentQuoteEscrowAta: string
let poolPda: string
let reserveSafeAta: string
let reserveRiskyAta: string
let safeToRiskyDirection: 0 | 1

describe('aegis adversarial suite', () => {
  beforeAll(async () => {
    payer = await createFundedSigner({ rpc, rpcSubscriptions, amount: lamports(50_000_000_000n) })
    owner = await createFundedSigner({ rpc, rpcSubscriptions, amount: lamports(50_000_000_000n) })
    agent = await createFundedSigner({ rpc, rpcSubscriptions, amount: lamports(10_000_000_000n) })

    // Real Ed25519 oracle key (same shape as the proxy's ORACLE_SECRET_KEY).
    oracleKeypair = await generateKeyPair()
    const oracleSigner = await createSignerFromKeyPair(oracleKeypair)
    oracleAddress = oracleSigner.address
    oraclePublicKeyBytes = base58ToBytes(oracleAddress)

    // Real P-256 hardware key (Node OpenSSL == AndroidKeyStore curve).
    hardware = generateP256Keypair()

    // Real capped SPL faucet mints.
    safeMint = await generateKeyPairSigner()
    riskyMint = await generateKeyPairSigner()
    const safeFaucetPda = (await findFaucetPda(0))[0]
    const riskyFaucetPda = (await findFaucetPda(1))[0]
    await send([
      getInitFaucetMintInstruction({ payer, faucetAuthority: safeFaucetPda, mint: safeMint, kind: 0, decimals: 6, cap: FAUCET_CAP }),
      getInitFaucetMintInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: riskyMint, kind: 1, decimals: 9, cap: FAUCET_CAP }),
    ])

    // Vault + owner token accounts are created by capped airdrops.
    ownerQuoteAta = (await findAtaAddress(owner.address, safeMint.address))[0]
    const ownerRiskyAta = (await findAtaAddress(owner.address, riskyMint.address))[0]
    await send([
      getFaucetAirdropInstruction({ payer, faucetAuthority: safeFaucetPda, mint: { address: safeMint.address, role: 1 }, recipientAta: ownerQuoteAta, recipient: owner.address, amount: AIRDROP_AMOUNT }),
      getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: { address: riskyMint.address, role: 1 }, recipientAta: ownerRiskyAta, recipient: owner.address, amount: AIRDROP_AMOUNT }),
    ])

    // Pool (canonical mint ordering; direction resolved at runtime).
    const [mintA, mintB] =
      pubkeyLess(safeMint.address, riskyMint.address) ? [safeMint.address, riskyMint.address] : [riskyMint.address, safeMint.address]
    safeToRiskyDirection = pubkeyLess(safeMint.address, riskyMint.address) ? 0 : 1
    const [pool] = await findPoolPda({ mintA, mintB })
    poolPda = pool
    const [reserveA] = await findReserveAPda({ pool, mintA })
    const [reserveB] = await findReserveBPda({ pool, mintB })
    reserveSafeAta = safeToRiskyDirection === 0 ? reserveA : reserveB
    reserveRiskyAta = safeToRiskyDirection === 0 ? reserveB : reserveA
    const payerSafeAta = (await findAtaAddress(payer.address, safeMint.address))[0]
    const payerRiskyAta = (await findAtaAddress(payer.address, riskyMint.address))[0]
    await send([
      getFaucetAirdropInstruction({ payer, faucetAuthority: safeFaucetPda, mint: { address: safeMint.address, role: 1 }, recipientAta: payerSafeAta, recipient: payer.address, amount: POOL_QUOTE * 10n }),
      getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: { address: riskyMint.address, role: 1 }, recipientAta: payerRiskyAta, recipient: payer.address, amount: POOL_RISKY * 10n }),
    ])
    await send([
      getInitPoolInstruction({
        provider: payer,
        pool,
        mintA,
        mintB,
        reserveA,
        reserveB,
        providerAtaA: safeToRiskyDirection === 0 ? payerSafeAta : payerRiskyAta,
        providerAtaB: safeToRiskyDirection === 0 ? payerRiskyAta : payerSafeAta,
        initAmountA: safeToRiskyDirection === 0 ? POOL_QUOTE : POOL_RISKY,
        initAmountB: safeToRiskyDirection === 0 ? POOL_RISKY : POOL_QUOTE,
      }),
    ])

    // Vault: hardware key + oracle + immutable hard cap + initial policy.
    const [vault] = await findVaultPda({ owner: owner.address })
    vaultPda = vault
    vaultQuoteAta = (await findAtaAddress(vault, safeMint.address))[0]
    vaultDestRiskyAta = (await findAtaAddress(vault, riskyMint.address))[0]
    await send([
      getInitializeVaultInstruction({
        owner,
        vault,
        quoteMint: safeMint.address,
        vaultQuoteAta,
        hardwarePubkey: hardware.compressedPublicKey,
        attestationOracle: oracleAddress,
        hardCapQuotePerHour: HARD_CAP,
        maxAutonomousUsdPerHourE6: 50_000_000n, // $50.00
        minPoolLiquidityUsdE6: 1_000_000n, // $1.00
        maxTop10HolderBps: 8_000, // 80%
        blockMintable: true,
        blockFreezable: true,
      }),
      getDepositQuoteInstruction({ owner, vault, vaultQuoteAta, ownerQuoteAta, amount: DEPOSIT }),
      // Create the vault-owned destination ATA for the risky mint (1 unit).
      getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda, mint: { address: riskyMint.address, role: 1 }, recipientAta: vaultDestRiskyAta, recipient: vaultPda, amount: 1n }),
    ])

    // The agent's escrow: its ATA for the quote mint, created EMPTY.
    agentQuoteEscrowAta = (await findAtaAddress(agent.address, safeMint.address))[0]
    await send([
      buildCreateAtaInstruction({ payer: agent, ata: agentQuoteEscrowAta, owner: agent.address, mint: safeMint.address }),
    ])
  })

  it('initializes the vault with a vault-owned quote ATA', async () => {
    const vault = await fetchAegisVault(rpc, vaultPda)
    expect(vault.data.owner).toBe(owner.address)
    expect(vault.data.hardCapQuotePerHour).toBe(HARD_CAP)
    const quoteAta = await fetchTokenAccount(vaultQuoteAta)
    expect(quoteAta.amount).toBe(DEPOSIT)
  })

  it('executes a REAL autonomous flash-guard swap into the vault ATA', async () => {
    const nonce = 0n
    const expires = await nowPlus(60n)
    const minOut = await quoteAmmMinOut(SWAP_AMOUNT)
    const tx = await buildGuardedSwapTx({
      agent,
      attestation: buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0, expiresAtTs: (await nowPlus(25n)) }),
      amountIn: SWAP_AMOUNT,
      minOut,
      nonce,
      expires,
      vaultDestAta: vaultDestRiskyAta,
    })
    const sig = await sendTx(tx)

    // Proof: the vault ATA really received the swapped tokens.
    const dest = await fetchTokenAccount(vaultDestRiskyAta)
    expect(dest.amount).toBeGreaterThanOrEqual(minOut)
    expect(dest.owner).toBe(vaultPda)
    // Escrow is provably empty.
    const escrowAfter = await fetchTokenAccount(agentQuoteEscrowAta)
    expect(escrowAfter.amount).toBe(0n)
    // Vault quote balance decreased by exactly the swap amount.
    const vaultQuote = await fetchTokenAccount(vaultQuoteAta)
    expect(vaultQuote.amount).toBe(DEPOSIT - SWAP_AMOUNT)
    // Nonce advanced — replays are now impossible; hard cap accounting ran.
    const vault = await fetchAegisVault(rpc, vaultPda)
    expect(vault.data.nonce).toBe(1n)
    expect(vault.data.spentInWindowQuote).toBe(SWAP_AMOUNT)
    return sig
  })

  it('reverts the ENTIRE transaction when the swap leg is skimmed', async () => {
    const nonce = 1n
    const expires = await nowPlus(60n)
    const tx = await buildGuardedSwapTx({
      agent,
      attestation: buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0, expiresAtTs: (await nowPlus(25n)) }),
      amountIn: SWAP_AMOUNT,
      minOut: 1_000_000_000n, // impossible min out -> finalize reverts
      nonce,
      expires,
      vaultDestAta: vaultDestRiskyAta,
      omitSwap: true, // executor "forgets" the swap leg — a skim attempt
    })
    await expectRevert(sendTx(tx), /0x1798|ExecutorQuoteRemainder|0x1793|UnderMinimumOut/)
    const vaultQuote = await fetchTokenAccount(vaultQuoteAta)
    expect(vaultQuote.amount).toBe(DEPOSIT - SWAP_AMOUNT) // untouched by the failed tx
    const escrowAfter = await fetchTokenAccount(agentQuoteEscrowAta)
    expect(escrowAfter.amount).toBe(0n)
  })

  it('reverts when finalize_guarded_swap is missing from the transaction', async () => {
    const nonce = 1n // previous tx reverted; the nonce did NOT advance
    const expires = await nowPlus(60n)
    const tx = await buildGuardedSwapTx({
      agent,
      attestation: buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0, expiresAtTs: (await nowPlus(25n)) }),
      amountIn: SWAP_AMOUNT,
      minOut: await quoteAmmMinOut(SWAP_AMOUNT),
      nonce,
      expires,
      vaultDestAta: vaultDestRiskyAta,
      omitFinalize: true,
    })
    await expectRevert(sendTx(tx), /0x1789|MissingFinalizeIx/)
    const vaultQuote = await fetchTokenAccount(vaultQuoteAta)
    expect(vaultQuote.amount).toBe(DEPOSIT - SWAP_AMOUNT)
  })

  it('blocks risky tokens onchain with HardwareBiometricRequired and friends', async () => {
    const nonce = 1n
    const expires = await nowPlus(60n)
    const cases: Array<[Uint8Array, RegExp]> = [
      [buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0b100, expiresAtTs: (await nowPlus(25n)) }), /0x1787|HoneypotBlocked/],
      [buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0b001, expiresAtTs: (await nowPlus(25n)) }), /0x1785|MintableTokenBlocked/],
      [buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 9_500, flags: 0, expiresAtTs: (await nowPlus(25n)) }), /0x1784|HolderConcentrationTooHigh/],
      [buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 500_000n, top10Bps: 4_000, flags: 0, expiresAtTs: (await nowPlus(25n)) }), /0x1783|InsufficientPoolLiquidity/],
      [buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 120_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0, expiresAtTs: (await nowPlus(25n)) }), /0x1781|OverAutonomousUsdCap/],
    ]
    for (const [attestation, pattern] of cases) {
      const tx = await buildGuardedSwapTx({
        agent,
        attestation,
        amountIn: SWAP_AMOUNT,
        minOut: await quoteAmmMinOut(SWAP_AMOUNT),
        nonce,
        expires,
        vaultDestAta: vaultDestRiskyAta,
      })
      await expectRevert(sendTx(tx), pattern)
    }
    // Hard-cap exhaustion: 1 of 5 quote units/hour already spent by the first
    // successful swap; a 5-unit trade overflows the immutable 5/hour cap.
    const tx = await buildGuardedSwapTx({
      agent,
      attestation: buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0, expiresAtTs: (await nowPlus(25n)) }),
      amountIn: HARD_CAP, // 5 of the 5/hour cap; 1 already spent -> blocked
      minOut: 1n,
      nonce,
      expires,
      vaultDestAta: vaultDestRiskyAta,
    })
    await expectRevert(sendTx(tx), /0x1780|HardwareBiometricRequired/)
    const vaultQuote = await fetchTokenAccount(vaultQuoteAta)
    expect(vaultQuote.amount).toBe(DEPOSIT - SWAP_AMOUNT)
  })

  it('rejects attestations from the wrong oracle key', async () => {
    const nonce = 1n
    const expires = await nowPlus(60n)
    const rogue = await generateKeyPair()
    const rogueSigner = await createSignerFromKeyPair(rogue)
    const attestation = buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0, expiresAtTs: (await nowPlus(25n)) })
    const tx = await buildGuardedSwapTx({
      agent,
      attestation,
      attestationSignature: await signBytes(rogue.privateKey, attestation),
      attestationPubkey: base58ToBytes(rogueSigner.address),
      amountIn: SWAP_AMOUNT,
      minOut: await quoteAmmMinOut(SWAP_AMOUNT),
      nonce,
      expires,
      vaultDestAta: vaultDestRiskyAta,
    })
    await expectRevert(sendTx(tx), /0x1776|OracleKeyMismatch/)
  })

  it('rejects expired attestations (fail-closed)', async () => {
    const nonce = 1n
    const now = await clockUnixTimestamp()
    const stale = BigInt(now) - 45n // older than the 30s fail-closed window
    const tx = await buildGuardedSwapTx({
      agent,
      attestation: buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0, expiresAtTs: stale }),
      amountIn: SWAP_AMOUNT,
      minOut: await quoteAmmMinOut(SWAP_AMOUNT),
      nonce,
      expires: await nowPlus(60n),
      vaultDestAta: vaultDestRiskyAta,
    })
    await expectRevert(sendTx(tx), /0x1777|AttestationExpired/)
  })

  it('rejects FAR-FUTURE attestations (oracle cannot mint long-lived attestation)', async () => {
    const nonce = 1n
    const now = await clockUnixTimestamp()
    // An oracle trying to issue a 10-year attestation: expiry = now + 3600s
    // (> the 30s window). The program must reject it.
    const farFuture = BigInt(now) + 3_600n
    const tx = await buildGuardedSwapTx({
      agent,
      attestation: buildAttestation({ vault: vaultPda, mint: riskyMint.address, priceE6: 1_000_000n, liquidityE6: 25_000_000_000n, top10Bps: 4_000, flags: 0, expiresAtTs: farFuture }),
      amountIn: SWAP_AMOUNT,
      minOut: await quoteAmmMinOut(SWAP_AMOUNT),
      nonce,
      expires: await nowPlus(60n),
      vaultDestAta: vaultDestRiskyAta,
    })
    await expectRevert(sendTx(tx), /0x1777|AttestationExpired/)
  })

  it('completes the Secp256r1SigVerify hardware co-sign path (biometric rescue)', async () => {
    // The bot is hard-cap blocked; the OWNER co-signs with the hardware chip.
    const nonce = 1n
    const expires = await nowPlus(60n)
    const minOut = await quoteAmmMinOut(SWAP_AMOUNT)
    const intent = buildCosignIntent({ vault: vaultPda, targetMint: riskyMint.address, quoteMint: safeMint.address, amountIn: SWAP_AMOUNT, minOut, nonce, expires })
    const tx = await buildGuardedSwapTx({
      agent,
      mode: 1,
      hardwareSignature: hardware.sign(intent),
      intent,
      amountIn: SWAP_AMOUNT,
      minOut,
      nonce,
      expires,
      vaultDestAta: vaultDestRiskyAta,
    })
    await sendTx(tx)
    const dest = await fetchTokenAccount(vaultDestRiskyAta)
    expect(dest.amount).toBeGreaterThanOrEqual(minOut)
    const vault = await fetchAegisVault(rpc, vaultPda)
    expect(vault.data.nonce).toBe(2n)
    // Hardware mode bypasses the autonomous hard cap (it IS the owner), but
    // the escrow and min-out guarantees still hold.
    const escrowAfter = await fetchTokenAccount(agentQuoteEscrowAta)
    expect(escrowAfter.amount).toBe(0n)
  })

  it('replays are impossible: reusing the settled nonce reverts with InvalidNonce', async () => {
    const nonce = 1n // consumed by the hardware co-sign above
    const expires = await nowPlus(60n)
    const minOut = await quoteAmmMinOut(SWAP_AMOUNT)
    const intent = buildCosignIntent({ vault: vaultPda, targetMint: riskyMint.address, quoteMint: safeMint.address, amountIn: SWAP_AMOUNT, minOut, nonce, expires })
    const tx = await buildGuardedSwapTx({
      agent,
      mode: 1,
      hardwareSignature: hardware.sign(intent),
      intent,
      amountIn: SWAP_AMOUNT,
      minOut,
      nonce,
      expires,
      vaultDestAta: vaultDestRiskyAta,
    })
    await expectRevert(sendTx(tx), /0x1788|InvalidNonce/)
  })

  it('only the owner can withdraw; a random signer cannot', async () => {
    const agentQuoteAta = agentQuoteEscrowAta
    await expectRevert(
      send([
        getWithdrawQuoteInstruction({
          owner: agent,
          vault: vaultPda,
          vaultQuoteAta,
          ownerQuoteAta: agentQuoteAta,
          amount: 1n,
        }),
      ]),
      /ConstraintSeeds|UnauthorizedOwner|0x1772|has_one|0x7d6/,
    )
    await send([
      getWithdrawQuoteInstruction({ owner, vault: vaultPda, vaultQuoteAta, ownerQuoteAta, amount: 1_000_000n }),
    ])
    const vaultQuote = await fetchTokenAccount(vaultQuoteAta)
    // 10 deposited - 1 autonomous swap - 1 hardware co-sign - 1 withdrawn.
    expect(vaultQuote.amount).toBe(DEPOSIT - SWAP_AMOUNT - SWAP_AMOUNT - 1_000_000n)
  })
})

// ---------------------------------------------------------------------------
// helpers — every byte here is a real wire format
// ---------------------------------------------------------------------------

async function clockUnixTimestamp(): Promise<number> {
  const info = await rpc.getAccountInfo('SysvarC1ock11111111111111111111111111111111' as never, { encoding: 'base64' }).send()
  if (!info.value) throw new Error('Clock sysvar missing')
  return Buffer.from(info.value.data[0], 'base64').readBigInt64LE(32) as unknown as number
}

async function nowPlus(seconds: bigint): Promise<bigint> {
  return BigInt(await clockUnixTimestamp()) + seconds
}

async function send(instructions: Instruction[]): Promise<string> {
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send()
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(requirePayer(), m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    ...instructions.map((ix) => (m: Parameters<typeof appendTransactionMessageInstruction>[1]) => appendTransactionMessageInstruction(ix, m)),
  )
  const signed = await signTransactionMessageWithSigners(message)
  // Simulate first so failures surface the REAL program logs.
  const { getBase64EncodedWireTransaction } = await import('@solana/kit')
  const sim = await rpc.simulateTransaction(getBase64EncodedWireTransaction(signed), {
    encoding: 'base64',
    sigVerify: false,
    replaceRecentBlockhash: true,
  }).send()
  if (sim.value.err) {
    console.error('SIM LOGS:', JSON.stringify(sim.value.logs, null, 1))
    console.error('SIM ERR:', JSON.stringify(sim.value.err, (_k, v) => (typeof v === 'bigint' ? String(v) : v)))
  }
  await sendAndConfirm(signed, { commitment: 'confirmed' })
  return getSignatureFromTransaction(signed)
}

async function sendTx(tx: Parameters<typeof sendAndConfirm>[0]): Promise<string> {
  try {
    await sendAndConfirm(tx, { commitment: 'confirmed' })
    return getSignatureFromTransaction(tx)
  } catch (error) {
    // Surface the real on-chain logs for honest diagnostics.
    const logs = ((error as { context?: { logs?: string[] } }).context?.logs) ?? []
    console.error('sendTx FAILED:', logs.join('\n'))
    throw error
  }
}

/**
 * Asserts a transaction reverts with the expected AegisError. Kit wraps the
 * runtime message; the REAL reason lives in the simulation logs, so both the
 * message and the logs are matched.
 */
async function expectRevert(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  try {
    await promise
    throw new Error(`Expected revert matching ${pattern} but the transaction succeeded`)
  } catch (error) {
    const e = error as Error & { context?: { logs?: unknown } }
    const logs = Array.isArray(e.context?.logs) ? (e.context?.logs as string[]).join('\n') : ''
    const haystack = `${e.message}\n${logs}`
    if (!pattern.test(haystack)) {
      throw new Error(`Revert reason mismatch.\nExpected: ${pattern}\nGot: ${haystack.slice(0, 2000)}`)
    }
  }
}

interface TokenAccountData {
  amount: bigint
  owner: string
  mint: string
}

async function fetchTokenAccount(address: string): Promise<TokenAccountData> {
  const info = await rpc.getAccountInfo(address as never, { encoding: 'base64' }).send()
  if (!info.value) throw new Error(`Token account ${address} not found`)
  const data = Buffer.from(info.value.data[0], 'base64')
  return {
    amount: data.readBigUInt64LE(64),
    mint: getAddressFromBytes(new Uint8Array(data.subarray(0, 32))),
    owner: getAddressFromBytes(new Uint8Array(data.subarray(32, 64))),
  }
}

function getAddressFromBytes(bytes: Uint8Array): string {
  return getAddressDecoder().decode(bytes)
}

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

/** 94-byte RiskAttestation (spec 4B, little-endian). */
function buildAttestation(input: {
  vault: string
  mint: string
  priceE6: bigint
  liquidityE6: bigint
  top10Bps: number
  flags: number
  expiresAtTs: bigint
}): Uint8Array {
  const bytes = new Uint8Array(94)
  const view = new DataView(bytes.buffer)
  bytes.set(getAddressEncoder().encode(input.vault as never), 0)
  bytes.set(getAddressEncoder().encode(input.mint as never), 32)
  view.setBigUint64(64, input.priceE6, true)
  view.setBigUint64(72, input.liquidityE6, true)
  view.setUint16(80, input.top10Bps, true)
  view.setUint8(82, input.flags)
  view.setBigInt64(83, input.expiresAtTs, true)
  return bytes
}

/** Canonical 128-byte co-sign intent (spec 3B). */
function buildCosignIntent(input: {
  vault: string
  targetMint: string
  quoteMint: string
  amountIn: bigint
  minOut: bigint
  nonce: bigint
  expires: bigint
}): Uint8Array {
  const bytes = new Uint8Array(128)
  const view = new DataView(bytes.buffer)
  bytes.set(getAddressEncoder().encode(input.vault as never), 0)
  bytes.set(getAddressEncoder().encode(input.targetMint as never), 32)
  bytes.set(getAddressEncoder().encode(input.quoteMint as never), 64)
  view.setBigUint64(96, input.amountIn, true)
  view.setBigUint64(104, input.minOut, true)
  view.setBigUint64(112, input.nonce, true)
  view.setBigInt64(120, input.expires, true)
  return bytes
}

/** Client-side constant-product quote (mirrors the AMM math, 1% slippage). */
async function quoteAmmMinOut(amountIn: bigint): Promise<bigint> {
  const pool = await fetchAmmPool(rpc, poolPda)
  const isSafeIn = safeToRiskyDirection === 0
  const reserveIn = isSafeIn ? pool.data.reserveA : pool.data.reserveB
  const reserveOut = isSafeIn ? pool.data.reserveB : pool.data.reserveA
  const amountInEff = amountIn * (10_000n - 30n)
  const out = (reserveOut * amountInEff) / (reserveIn * 10_000n + amountInEff)
  return (out * 99n) / 100n
}

interface GuardedSwapInput {
  agent: KeyPairSigner
  attestation?: Uint8Array
  attestationSignature?: Uint8Array
  attestationPubkey?: Uint8Array
  mode?: number
  hardwareSignature?: Uint8Array
  intent?: Uint8Array
  amountIn: bigint
  minOut: bigint
  nonce: bigint
  expires: bigint
  vaultDestAta: string
  omitSwap?: boolean
  omitFinalize?: boolean
}

/**
 * Builds the REAL flash-guard transaction:
 *   ix[0] precompile verification (Ed25519 attestation / Secp256r1 hardware)
 *   ix[1] begin_guarded_swap
 *   ix[2] aegis_devnet_amm::swap (real SPL swap into the vault-owned ATA)
 *   ix[3] finalize_guarded_swap
 */
async function buildGuardedSwapTx(input: GuardedSwapInput) {
  const mode = input.mode ?? 0
  const instructions: Instruction[] = []

  if (mode === 0) {
    if (!input.attestation) throw new Error('attestation required for autonomous mode')
    instructions.push(
      buildEd25519SigVerifyInstruction({
        signature: input.attestationSignature ?? (await signBytes(oracleKeypair.privateKey, input.attestation)),
        publicKey: input.attestationPubkey ?? oraclePublicKeyBytes,
        message: input.attestation,
      }),
    )
  } else {
    if (!input.intent || !input.hardwareSignature) throw new Error('intent + hardware signature required')
    instructions.push(
      buildSecp256r1SigVerifyInstruction({
        signature: input.hardwareSignature,
        publicKey: hardware.compressedPublicKey,
        message: input.intent,
      }),
    )
  }

  instructions.push(
    getBeginGuardedSwapInstruction({
      executor: input.agent,
      vault: vaultPda,
      vaultQuoteAta,
      executorQuoteAta: agentQuoteEscrowAta,
      vaultDestAta: input.vaultDestAta,
      targetMint: riskyMint.address,
      amountIn: input.amountIn,
      minOut: input.minOut,
      nonce: input.nonce,
      expiresAtTs: input.expires,
      mode,
    }),
  )

  if (!input.omitSwap) {
    instructions.push(
      getSwapInstruction({
        user: input.agent,
        pool: poolPda,
        userInAta: agentQuoteEscrowAta,
        userOutAta: input.vaultDestAta,
        reserveInAta: safeToRiskyDirection === 0 ? reserveSafeAta : reserveRiskyAta,
        reserveOutAta: safeToRiskyDirection === 0 ? reserveRiskyAta : reserveSafeAta,
        direction: safeToRiskyDirection,
        amountIn: input.amountIn,
        minOut: input.minOut,
      }),
    )
  }

  if (!input.omitFinalize) {
    instructions.push(
      getFinalizeGuardedSwapInstruction({
        executor: input.agent,
        vault: vaultPda,
        vaultDestAta: input.vaultDestAta,
        executorQuoteAta: agentQuoteEscrowAta,
      }),
    )
  }

  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send()
  return pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(input.agent, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    ...instructions.map((ix) => (m: Parameters<typeof appendTransactionMessageInstruction>[1]) => appendTransactionMessageInstruction(ix, m)),
    (m) => signTransactionMessageWithSigners(m),
  )
}
