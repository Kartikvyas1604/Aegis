/**
 * DEVNET BOOTSTRAP (idempotent) — creates or reuses the real demo state:
 *   1. faucet mints (safe 6 decimals / risky 9 decimals, capped, PDA authority)
 *   2. faucet airdrops to provider / owner / agent
 *   3. constant-product pool with real liquidity
 *   4. vault for the demo owner (hardware key + oracle + immutable hard cap)
 *   5. hardware-key rotation (real set_hardware_pubkey) to the persisted demo key
 *   6. deposit + agent escrow setup
 *
 * Safe to re-run: every step checks onchain state first. Run with a funded
 * payer: pnpm exec tsx scripts/setup-devnet.ts [payer-keypair.json]
 * (devnet's RPC faucet is closed as of Dec 2026 — fund the payer once via
 * https://faucet.solana.com, then this script does the rest.)
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPrivateKey, createSign, generateKeyPairSync } from 'node:crypto'
import nacl from 'tweetnacl'
import {
  appendTransactionMessageInstruction,
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPairSigner,
  getProgramDerivedAddress,
  getUtf8Encoder,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit'
import { AMM_PROGRAM_ID, VAULT_PROGRAM_ID, SYSTEM_PROGRAM_ID, TOKEN_PROGRAM_ID, base58Decode, base58Encode, base58ToBytes, buildCreateAtaInstruction, findAtaAddress } from '../src/precompiles'
import {
  fetchAegisVault,
  findPoolPda,
  findReserveAPda,
  findReserveBPda,
  findVaultPda,
  getDepositQuoteInstruction,
  getFaucetAirdropInstruction,
  getInitializeVaultInstruction,
  getInitFaucetMintInstruction,
  getInitPoolInstruction,
  getSetHardwarePubkeyInstruction,
} from '../../anchor/src'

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
const FAUCET_CAP = 1_000_000_000_000n
const POOL_QUOTE = 50_000_000n
const POOL_RISKY = 50_000_000_000n
const DEPOSIT = 10_000_000n

interface HardwareKey {
  compressedPublicKey: Uint8Array
  privateKeyDer: Uint8Array
  sign(message: Uint8Array): Uint8Array
}

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')
const P256_HALF_N = BigInt('0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8')

function normalizeLowS(der: Uint8Array): Uint8Array {
  let idx = 2
  const rLen = der[idx + 1]
  const rBytes = der.subarray(idx + 2, idx + 2 + rLen)
  idx += 2 + rLen
  const sLen = der[idx + 1]
  const sBytes = der.subarray(idx + 2, idx + 2 + sLen)
  const rBi = BigInt(`0x${Buffer.from(rBytes).toString('hex')}`)
  let sBi = BigInt(`0x${Buffer.from(sBytes).toString('hex')}`)
  if (sBi > P256_HALF_N) sBi = P256_N - sBi
  const fixed32 = (value: bigint): Uint8Array => new Uint8Array(Buffer.from(value.toString(16).padStart(64, '0'), 'hex'))
  return Uint8Array.from([...fixed32(rBi), ...fixed32(sBi)])
}

/** Generates a REAL P-256 keypair (same algorithm as the Android enclave). */
function generateP256Keypair(): HardwareKey {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = publicKey.export({ type: 'spki', format: 'jwk' }) as { x: string; y: string }
  const x = Buffer.from(jwk.x.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  const y = Buffer.from(jwk.y.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  const prefix = (y[y.length - 1] & 1) === 1 ? 0x03 : 0x02
  const privateKeyDer = privateKey.export({ type: 'pkcs8', format: 'der' })
  const compressedPublicKey = new Uint8Array([prefix, ...x])
  return {
    compressedPublicKey,
    privateKeyDer: new Uint8Array(privateKeyDer),
    sign(message: Uint8Array): Uint8Array {
      const der = createSign('sha256').update(message).sign(privateKey)
      return normalizeLowS(der)
    },
  }
}

/** Reconstructs the hardware key from a persisted PKCS8 DER (base64). */
function loadPersistedHardwareKey(secretBase64: string): HardwareKey | null {
  try {
    const privateKey = createPrivateKey({ key: Buffer.from(secretBase64, 'base64'), format: 'der', type: 'pkcs8' })
    const jwk = privateKey.export({ format: 'jwk' }) as { x?: string; y?: string }
    if (!jwk.x || !jwk.y) return null
    const x = Buffer.from(jwk.x.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    const y = Buffer.from(jwk.y.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    const prefix = (y[y.length - 1] & 1) === 1 ? 0x03 : 0x02
    const privateKeyDer = privateKey.export({ type: 'pkcs8', format: 'der' })
    return {
      compressedPublicKey: new Uint8Array([prefix, ...x]),
      privateKeyDer: new Uint8Array(privateKeyDer),
      sign(message: Uint8Array): Uint8Array {
        const der = createSign('sha256').update(message).sign(privateKey)
        return normalizeLowS(der)
      },
    }
  } catch {
    return null
  }
}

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

function log(section: string, detail?: string): void {
  console.log(`  ${section}${detail ? ` — ${detail}` : ''}`)
}

async function main(): Promise<void> {
  const payerPath = process.argv[2] ?? `${process.env.HOME}/.config/solana/id.json`
  const payerSecret = new Uint8Array(JSON.parse(readFileSync(resolve(payerPath), 'utf8')) as number[])
  const payer = await createKeyPairSignerFromPrivateKeyBytes(payerSecret.subarray(0, 32))
  const payerAddress = payer.address
  console.log(`devnet bootstrap (payer ${payerAddress})`)

  const oracleEnv = readEnvFile(new URL('../../aegis-proxy/.env', import.meta.url).pathname)
  if (!oracleEnv.ORACLE_SECRET_KEY) {
    throw new Error('aegis-proxy/.env must contain ORACLE_SECRET_KEY (run aegis-proxy scripts/gen-oracle-key.mjs first)')
  }
  const oracleKeypair = nacl.sign.keyPair.fromSecretKey(new Uint8Array(Buffer.from(oracleEnv.ORACLE_SECRET_KEY, 'base64')))
  const oracleAddress = base58Encode(oracleKeypair.publicKey)
  log('oracle', oracleAddress)

  // Demo owner: the payer itself (it is already funded on devnet).
  const ownerSigner: KeyPairSigner = payer
  const ownerAddress = payerAddress
  log('demo owner', ownerAddress)

  // Hardware key: reuse the persisted demo key so the phone can co-sign.
  const agentEnv0 = readEnvFile(new URL('../.env', import.meta.url).pathname)
  const hardware = (agentEnv0.DEMO_HARDWARE_SECRET ? loadPersistedHardwareKey(agentEnv0.DEMO_HARDWARE_SECRET) : null) ?? generateP256Keypair()
  const hardwareHex = Buffer.from(hardware.compressedPublicKey).toString('hex')
  log('hardware pubkey', `${hardwareHex.slice(0, 24)}…`)
  const { appendFileSync } = await import('node:fs')
  if (!agentEnv0.DEMO_HARDWARE_SECRET) {
    appendFileSync(new URL('../.env', import.meta.url).pathname, `DEMO_HARDWARE_SECRET=${Buffer.from(hardware.privateKeyDer).toString('base64')}\n`)
    console.log('  (hardware private key persisted to aegis-agent/.env — gitignored)')
  }
  appendFileSync(new URL('../.env', import.meta.url).pathname, `DEMO_HARDWARE_PUBKEY_HEX=${hardwareHex}\nDEMO_OWNER_PUBKEY=${ownerAddress}\n`)

  const rpc = createSolanaRpc(SOLANA_RPC)
  const rpcSubscriptions = createSolanaRpcSubscriptions(SOLANA_RPC.replace(/^http/, 'ws'))
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })

  const send = async (instructions: Instruction[], feePayer: KeyPairSigner = payer): Promise<string> => {
    const { value: latestBlockhash } = await rpc.getLatestBlockhash().send()
    let message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(feePayer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    )
    for (const ix of instructions) message = appendTransactionMessageInstruction(ix, message as never) as typeof message
    const tx = await signTransactionMessageWithSigners(message as never)
    await sendAndConfirm(tx as never, { commitment: 'confirmed' })
    return (await import('@solana/kit')).getSignatureFromTransaction(tx)
  }

  const accountExists = async (address: string): Promise<boolean> => {
    const info = await rpc.getAccountInfo(address as never, { encoding: 'base64' }).send()
    return info.value !== null
  }

  // 1) Faucet mints (reuse the onchain faucet authorities when they exist).
  const safeFaucetPda = (await getProgramDerivedAddress({ programAddress: AMM_PROGRAM_ID as never, seeds: [getUtf8Encoder().encode('faucet'), new Uint8Array([0])] }))[0]
  const riskyFaucetPda = (await getProgramDerivedAddress({ programAddress: AMM_PROGRAM_ID as never, seeds: [getUtf8Encoder().encode('faucet'), new Uint8Array([1])] }))[0]

  const readFaucetMint = async (faucetPda: string): Promise<string | null> => {
    const info = await rpc.getAccountInfo(faucetPda as never, { encoding: 'base64' }).send()
    if (!info.value) return null
    return decodeBase58(new Uint8Array(Buffer.from(info.value.data[0], 'base64').subarray(9, 41)))
  }

  let safeMintAddress = await readFaucetMint(safeFaucetPda as string)
  let riskyMintAddress = await readFaucetMint(riskyFaucetPda as string)

  if (safeMintAddress && riskyMintAddress) {
    log('faucet mints already exist', `${safeMintAddress.slice(0, 8)}… / ${riskyMintAddress.slice(0, 8)}…`)
  } else {
    const safeMint = await generateKeyPairSigner()
    const riskyMint = await generateKeyPairSigner()
    const sig1 = await send([
      getInitFaucetMintInstruction({ payer, faucetAuthority: safeFaucetPda as never, mint: safeMint, kind: 0, decimals: 6, cap: FAUCET_CAP }),
      getInitFaucetMintInstruction({ payer, faucetAuthority: riskyFaucetPda as never, mint: riskyMint, kind: 1, decimals: 9, cap: FAUCET_CAP }),
    ])
    safeMintAddress = safeMint.address
    riskyMintAddress = riskyMint.address
    log('faucet mints created', `sig ${sig1.slice(0, 16)}…`)
  }

  // 2) Pool (reuse when present).
  const [mintA, mintB] = pubkeyLess(safeMintAddress, riskyMintAddress) ? [safeMintAddress, riskyMintAddress] : [riskyMintAddress, safeMintAddress]
  const direction: 0 | 1 = pubkeyLess(safeMintAddress, riskyMintAddress) ? 0 : 1
  const [poolPda] = await findPoolPda({ mintA: mintA as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
  if (await accountExists(poolPda as string)) {
    log('pool already exists', poolPda as string)
  } else {
    const payerSafeAta = (await findAtaAddress(payerAddress, safeMintAddress))[0]
    const payerRiskyAta = (await findAtaAddress(payerAddress, riskyMintAddress))[0]
    const [reserveA] = await findReserveAPda({ pool: poolPda as never, mintA: mintA as never }, { programAddress: AMM_PROGRAM_ID as never })
    const [reserveB] = await findReserveBPda({ pool: poolPda as never, mintB: mintB as never }, { programAddress: AMM_PROGRAM_ID as never })
    const airdropSigs = await send([
      getFaucetAirdropInstruction({ payer, faucetAuthority: safeFaucetPda as never, mint: { address: safeMintAddress as never, role: 1 }, recipientAta: payerSafeAta as never, recipient: payerAddress as never, amount: POOL_QUOTE * 10n }),
      getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda as never, mint: { address: riskyMintAddress as never, role: 1 }, recipientAta: payerRiskyAta as never, recipient: payerAddress as never, amount: POOL_RISKY * 10n }),
    ])
    log('provider airdrops', `sig ${airdropSigs.slice(0, 16)}…`)
    const sig3 = await send([
      getInitPoolInstruction({
        provider: payer,
        pool: poolPda as never,
        mintA: mintA as never,
        mintB: mintB as never,
        reserveA: reserveA as never,
        reserveB: reserveB as never,
        providerAtaA: (direction === 0 ? payerSafeAta : payerRiskyAta) as never,
        providerAtaB: (direction === 0 ? payerRiskyAta : payerSafeAta) as never,
        initAmountA: direction === 0 ? POOL_QUOTE : POOL_RISKY,
        initAmountB: direction === 0 ? POOL_RISKY : POOL_QUOTE,
      }),
    ])
    log('pool created', `${poolPda} sig ${sig3.slice(0, 16)}…`)
  }

  // 2b) SAFE-TARGET mint + second pool (quote <-> target) — the "safe" agent
  // target. A real payer-authority SPL mint (6 decimals) with real supply and
  // a REAL constant-product pool; the proxy maps it to a liquid mainnet
  // CoinGecko token so the risk data is live. Idempotent: reuses the mint
  // persisted in aegis-agent/.env and skips the pool when it exists.
  const agentEnvForTarget = readEnvFile(new URL('../.env', import.meta.url).pathname)
  const persistedTarget = agentEnvForTarget.DEVNET_SAFE_TARGET_MINT
  let safeTargetMintAddress = persistedTarget && (await accountExists(persistedTarget)) ? persistedTarget : null

  const getCreateAccountInstructionRaw = (input: {
    newAccount: KeyPairSigner
    payer: string
    space: number
    lamports: bigint
    ownerProgram: string
  }): Instruction => {
    // System CreateAccount wire format: u32 LE enum — CreateAccount = 0 —
    // then lamports u64 + space u64 + owner program 32B = 52 bytes.
    const data = new Uint8Array(52)
    const view = new DataView(data.buffer)
    view.setUint32(0, 0, true)
    view.setBigUint64(4, input.lamports, true)
    view.setBigUint64(12, BigInt(input.space), true)
    data.set(base58ToBytes(input.ownerProgram), 20)
    return {
      programAddress: SYSTEM_PROGRAM_ID as never,
      accounts: [
        // System CreateAccount order: [from (payer), to (new account),
        // owner program] — each writable signer.
        { address: input.payer as never, role: 3 },
        { address: input.newAccount.address as never, role: 3, signer: input.newAccount },
        { address: input.ownerProgram as never, role: 0 },
      ] as never,
      data,
    } as Instruction
  }

  const getInitializeMint2InstructionRaw = (input: {
    mint: string
    decimals: number
    mintAuthority: string
  }): Instruction => {
    // InitializeMint2 (enum 20): u8 decimals + u8 authority[32] +
    // COption<Pubkey> freeze authority. SPL's COption is VARIABLE-LENGTH:
    // None = u32 tag only (4 bytes) → 38 bytes total with no freeze
    // authority; the unpack does an exact-length check.
    const data = new Uint8Array(38)
    data[0] = 20 // InitializeMint2
    data[1] = input.decimals
    data.set(base58ToBytes(input.mintAuthority), 2)
    new DataView(data.buffer).setUint32(34, 0, true) // COption tag: None
    return {
      programAddress: TOKEN_PROGRAM_ID as never,
      accounts: [{ address: input.mint as never, role: 1 }],
      data,
    }
  }

  const getMintToInstructionRaw = (input: {
    mint: string
    destination: string
    authority: string
    amount: bigint
  }): Instruction => {
    const data = new Uint8Array(9)
    data[0] = 7 // MintTo
    new DataView(data.buffer).setBigUint64(1, input.amount, true)
    return {
      programAddress: TOKEN_PROGRAM_ID as never,
      accounts: [
        { address: input.mint as never, role: 1 },
        { address: input.destination as never, role: 1 },
        { address: input.authority as never, role: 2 },
      ],
      data,
    }
  }

  const SAFE_TARGET_SUPPLY = 5_000_000_000n // 5,000 tokens @ 6 decimals
  if (!safeTargetMintAddress) {
    const safeTargetMint = await generateKeyPairSigner()
    safeTargetMintAddress = safeTargetMint.address
    const rentMint = await rpc.getMinimumBalanceForRentExemption(82n).send()
    const payerTargetAta = (await findAtaAddress(payerAddress, safeTargetMintAddress))[0]
    const sigT = await send([
      getCreateAccountInstructionRaw({ newAccount: safeTargetMint, payer: payerAddress, space: 82, lamports: rentMint, ownerProgram: TOKEN_PROGRAM_ID }),
      getInitializeMint2InstructionRaw({ mint: safeTargetMintAddress, decimals: 6, mintAuthority: payerAddress }),
      buildCreateAtaInstruction({ payer: payerAddress, ata: payerTargetAta, owner: payerAddress, mint: safeTargetMintAddress }),
      getMintToInstructionRaw({ mint: safeTargetMintAddress, destination: payerTargetAta, authority: payerAddress, amount: SAFE_TARGET_SUPPLY }),
    ])
    log('safe-target mint created', `${safeTargetMintAddress.slice(0, 8)}… sig ${sigT.slice(0, 16)}…`)
    appendFileSync(new URL('../.env', import.meta.url).pathname, `DEVNET_SAFE_TARGET_MINT=${safeTargetMintAddress}\n`)
  } else {
    log('safe-target mint already exists', `${safeTargetMintAddress.slice(0, 8)}…`)
  }

  // Second pool: quote (safe faucet) <-> safe target. Real liquidity so the
  // "safe" agent run is a REAL swap that settles.
  {
    const [tMintA, tMintB] = pubkeyLess(safeMintAddress, safeTargetMintAddress)
      ? [safeMintAddress, safeTargetMintAddress]
      : [safeTargetMintAddress, safeMintAddress]
    const tDirection: 0 | 1 = pubkeyLess(safeMintAddress, safeTargetMintAddress) ? 0 : 1
    const [targetPoolPda] = await findPoolPda({ mintA: tMintA as never, mintB: tMintB as never }, { programAddress: AMM_PROGRAM_ID as never })
    if (await accountExists(targetPoolPda as string)) {
      log('safe-target pool already exists', targetPoolPda as string)
    } else {
      const POOL_TARGET = 1_000_000_000n // 1,000 target tokens ↔ 50 quote → ~$0.05/target
      const payerSafeAta2 = (await findAtaAddress(payerAddress, safeMintAddress))[0]
      const payerTargetAta2 = (await findAtaAddress(payerAddress, safeTargetMintAddress))[0]
      const [tReserveA] = await findReserveAPda({ pool: targetPoolPda as never, mintA: tMintA as never }, { programAddress: AMM_PROGRAM_ID as never })
      const [tReserveB] = await findReserveBPda({ pool: targetPoolPda as never, mintB: tMintB as never }, { programAddress: AMM_PROGRAM_ID as never })
      const sigU = await send([
        getInitPoolInstruction({
          provider: payer,
          pool: targetPoolPda as never,
          mintA: tMintA as never,
          mintB: tMintB as never,
          reserveA: tReserveA as never,
          reserveB: tReserveB as never,
          providerAtaA: (tDirection === 0 ? payerSafeAta2 : payerTargetAta2) as never,
          providerAtaB: (tDirection === 0 ? payerTargetAta2 : payerSafeAta2) as never,
          initAmountA: tDirection === 0 ? POOL_QUOTE : POOL_TARGET,
          initAmountB: tDirection === 0 ? POOL_TARGET : POOL_QUOTE,
        }),
      ])
      log('safe-target pool created', `${targetPoolPda} sig ${sigU.slice(0, 16)}…`)
    }
  }

  // 3) Vault (payer-owned) + deposit.
  const [vaultPda] = await findVaultPda({ owner: ownerAddress as never }, { programAddress: VAULT_PROGRAM_ID as never })
  if (await accountExists(vaultPda as string)) {
    log('vault already exists', vaultPda as string)
  } else {
    const vaultQuoteAta = (await findAtaAddress(vaultPda as string, safeMintAddress))[0]
    const vaultRiskyAta = (await findAtaAddress(vaultPda as string, riskyMintAddress))[0]
    const ownerSafeAta = (await findAtaAddress(ownerAddress, safeMintAddress))[0]
    const airdropSigs = await send([
      getFaucetAirdropInstruction({ payer, faucetAuthority: safeFaucetPda as never, mint: { address: safeMintAddress as never, role: 1 }, recipientAta: ownerSafeAta as never, recipient: ownerAddress as never, amount: 100_000_000n }),
      getFaucetAirdropInstruction({ payer, faucetAuthority: riskyFaucetPda as never, mint: { address: riskyMintAddress as never, role: 1 }, recipientAta: vaultRiskyAta as never, recipient: vaultPda as never, amount: 1n }),
    ])
    log('owner airdrop + vault dest ATA seed', `sig ${airdropSigs.slice(0, 16)}…`)
    const sig4 = await send([
      getInitializeVaultInstruction({
        owner: ownerSigner,
        vault: vaultPda as never,
        quoteMint: safeMintAddress as never,
        vaultQuoteAta: vaultQuoteAta as never,
        hardwarePubkey: hardware.compressedPublicKey,
        attestationOracle: oracleAddress as never,
        hardCapQuotePerHour: 5_000_000n,
        maxAutonomousUsdPerHourE6: 50_000_000n,
        minPoolLiquidityUsdE6: 1_000_000n,
        maxTop10HolderBps: 8_000,
        blockMintable: true,
        blockFreezable: true,
      }),
      getDepositQuoteInstruction({ owner: ownerSigner, vault: vaultPda as never, vaultQuoteAta: vaultQuoteAta as never, ownerQuoteAta: ownerSafeAta as never, amount: DEPOSIT }),
    ])
    log('vault initialized + funded', `${vaultPda} sig ${sig4.slice(0, 16)}…`)
  }

  // 4) Rotate the vault's hardware key to the persisted demo key when needed.
  const vault = await fetchAegisVault(rpc, vaultPda as never)
  const enrolledHex = Buffer.from(vault.data.hardwarePubkey).toString('hex')
  if (enrolledHex !== hardwareHex) {
    const sig5 = await send([
      getSetHardwarePubkeyInstruction({
        owner: ownerSigner,
        vault: vaultPda as never,
        hardwarePubkey: hardware.compressedPublicKey,
      }),
    ])
    log('hardware key rotated onchain', `sig ${sig5.slice(0, 16)}…`)
  } else {
    log('hardware key already enrolled', hardwareHex.slice(0, 24) + '…')
  }

  // 5) Agent escrow.
  const agentEnv = readEnvFile(new URL('../.env', import.meta.url).pathname)
  if (agentEnv.AGENT_SECRET_KEY) {
    const agentKeypair = nacl.sign.keyPair.fromSecretKey(base58Decode(agentEnv.AGENT_SECRET_KEY))
    const agentAddress = base58Encode(agentKeypair.publicKey)
    const agentEscrowAta = (await findAtaAddress(agentAddress, safeMintAddress))[0]
    if (!(await accountExists(agentEscrowAta))) {
      const sig6 = await send([buildCreateAtaInstruction({ payer: payerAddress, ata: agentEscrowAta, owner: agentAddress, mint: safeMintAddress })])
      log('agent escrow created', `${agentAddress} sig ${sig6.slice(0, 16)}…`)
    } else {
      log('agent escrow already exists', agentAddress)
    }
  } else {
    log('agent keypair missing', 'set AGENT_SECRET_KEY in aegis-agent/.env then re-run')
  }

  console.log('\n✅ devnet bootstrap complete — copy into .env files:')
  console.log(`DEVNET_SAFE_MINT=${safeMintAddress}`)
  console.log(`DEVNET_RISKY_MINT=${riskyMintAddress}`)
  console.log(`DEVNET_SAFE_TARGET_MINT=${safeTargetMintAddress}`)
  console.log(`VAULT_PUBKEY=${vaultPda}`)
  console.log(`(oracle=${oracleAddress}, owner=${ownerAddress})`)
}

function decodeBase58(bytes: Uint8Array): string {
  return base58Encode(bytes)
}

main().catch((error) => {
  console.error(`bootstrap failed: ${error instanceof Error ? error.message : error}`)
  const cause = (error as { cause?: { context?: { logs?: string[] } } }).cause
  if (cause?.context?.logs) console.error(cause.context.logs.join('\n'))
  process.exit(1)
})
