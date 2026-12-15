import nacl from 'tweetnacl'
import WebSocket from 'ws'
import {
  PROXY_URL,
  SLIPPAGE_BPS,
  SOLANA_RPC,
  TRADE_AMOUNT,
  VAULT_PROGRAM_ID,
  proxy,
  type RiskReport,
} from './config'
import {
  agentSigner,
  buildGuardedSwapTx,
  canonicalIntentBytes,
  createKit,
  ensureSwapAccounts,
  quoteConstantProduct,
  readAmmPool,
  readVaultState,
  sendTx,
  tokenBalance,
} from './swap'
import { base58Decode, base58Encode, base58ToBytes, findAtaAddress } from './precompiles'
import { loadAgentKeypair } from './config'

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
 * The AEGIS autonomous trading daemon (spec GATE 5):
 *
 *   1. Receives AGENT_RUN from the proxy relay (Trigger Live Agent Trade).
 *   2. Fetches a LIVE CoinGecko attestation from the proxy.
 *   3. Builds + broadcasts the flash-guard transaction onchain.
 *   4. Safe token + policy-clean attestation -> real swap settles.
 *   5. Risky token / over-cap -> the vault program reverts with
 *      HardwareBiometricRequired -> the agent escalates the EXACT failed
 *      attempt to the phone (co-sign relay) and waits for a biometric verdict.
 *   6. Hardware co-sign -> rebuilds with Secp256r1SigVerify and executes.
 *
 * Every step is a real onchain transaction or real HTTP/WS call — no mocks.
 */

/** The agent fee-payer address (deterministic from AGENT_SECRET_KEY). */
function loadAgentKeypairAddress(): string {
  return agentAddressMemo ?? (agentAddressMemo = base58Encode(nacl.sign.keyPair.fromSecretKey(loadAgentKeypair().secretKey).publicKey))
}
let agentAddressMemo: string | null = null

export interface BotOptions {
  /** Vault PDA to operate on. */
  vault: string
  /** 'safe' -> quote-mint-adjacent safe token, 'risky' -> the risky token. */
  tokenKind: 'safe' | 'risky'
  onLog?: (line: string) => void
}

interface PendingAttempt {
  intent: Uint8Array
  context: Awaited<ReturnType<typeof buildSwapContext>>
  minOut: bigint
  riskReport: RiskReport
}

interface BotState {
  pendingChallenges: Map<string, PendingAttempt>
}

async function buildSwapContext(
  kit: ReturnType<typeof createKit>,
  agentAddress: string,
  vault: string,
  tokenKind: 'safe' | 'risky',
  amountIn: bigint,
) {
  const { rpc } = kit
  // The vault owner = the wallet the vault PDA was initialized for; we can
  // read it straight off the vault account.
  const vaultInfo = await rpc.getAccountInfo(vault as never, { encoding: 'base64' }).send()
  if (!vaultInfo.value) throw new Error(`Vault ${vault} not found onchain`)
  const vaultData = Buffer.from(vaultInfo.value.data[0], 'base64')
  const owner = await (async () => {
    const data = vaultData
    // owner is the first 32 bytes after the 8-byte discriminator
    const bytes = new Uint8Array(data.subarray(8, 40))
    const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
    const digits: number[] = []
    for (const byte of bytes) {
      let carry = byte
      for (let i = 0; i < digits.length; i++) {
        carry += (digits[i] ?? 0) << 8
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
    for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i] ?? 0]
    return out
  })()

  const { vaultPda, vault: vaultState } = await readVaultState(rpc, owner)
  if (vaultPda !== vault) throw new Error(`Vault ${vault} is not the PDA for owner ${owner}`)
  const quoteMint = vaultState.data.quoteMint

  // Target mint for the tokenKind — explicit, never a silent fallback:
  //   'risky' -> the capped risky faucet mint (CoinGecko-mapped to a real
  //              long-tail token; the vault blocks it onchain).
  //   'safe'  -> DEVNET_SAFE_TARGET_MINT (second AMM pool, CoinGecko-mapped
  //              to a liquid mainnet token). If unset, FAIL LOUDLY — trading
  //              the risky mint on a "safe" run would be a lie.
  const targetMint = await (async (): Promise<string> => {
    const env = tokenKind === 'risky' ? process.env.DEVNET_RISKY_MINT : process.env.DEVNET_SAFE_TARGET_MINT
    if (env && env.trim().length > 0) return env.trim()
    if (tokenKind === 'safe') {
      throw new Error('DEVNET_SAFE_TARGET_MINT is not set — run aegis-agent/scripts/setup-devnet.ts to create the safe-target faucet + pool')
    }
    return findRiskyMint(rpc)
  })()
  if (targetMint === quoteMint) throw new Error('Target mint equals the quote mint — nothing to swap')

  // Find the pool for (quoteMint, targetMint).
  const [mintA, mintB] = pubkeyLess(quoteMint, targetMint) ? [quoteMint, targetMint] : [targetMint, quoteMint]
  const { poolPda, pool, reserveA, reserveB } = await readAmmPool(rpc, mintA, mintB)
  const direction: 0 | 1 = quoteMint === mintA ? 0 : 1
  const reserveIn = direction === 0 ? pool.data.reserveA : pool.data.reserveB
  if (reserveIn <= 0n) throw new Error('Pool has no liquidity in the quote reserve')

  const nonce = vaultState.data.nonce
  const now = Math.floor(Date.now() / 1000)
  const expiresAtTs = BigInt(now + 60)

  const escrowAta = (await findAtaAddress(agentAddress, quoteMint))[0] as string
  const vaultDestAta = (await findAtaAddress(vaultPda, targetMint))[0] as string

  const minOut = quoteConstantProduct(reserveIn, direction === 0 ? pool.data.reserveB : pool.data.reserveA, amountIn, SLIPPAGE_BPS)

  return {
    vaultPda,
    owner,
    quoteMint,
    targetMint,
    poolPda,
    reserveInAta: direction === 0 ? reserveA : reserveB,
    reserveOutAta: direction === 0 ? reserveB : reserveA,
    direction,
    escrowAta,
    vaultDestAta,
    agentAddress,
    nonce: BigInt(nonce),
    amountIn,
    minOut,
    expiresAtTs,
  }
}

type SwapContext = Awaited<ReturnType<typeof buildSwapContext>>

/** Resolves the risky mint: env override, else the AMM faucet PDA (kind=1). */
async function findRiskyMint(rpc: ReturnType<typeof createKit>['rpc']): Promise<string> {
  const env = process.env.DEVNET_RISKY_MINT
  if (env && env.trim().length > 0) return env.trim()
  // The faucet PDA account stores the mint at offset 8+1 (discriminator+kind).
  const { getProgramDerivedAddress } = await import('@solana/kit')
  const { AMM_PROGRAM_ID } = await import('./precompiles')
  const [faucetPda] = await getProgramDerivedAddress({
    programAddress: AMM_PROGRAM_ID as never,
    seeds: [new TextEncoder().encode('faucet'), new Uint8Array([1])],
  })
  const info = await rpc.getAccountInfo(faucetPda as never, { encoding: 'base64' }).send()
  if (!info.value) throw new Error('Risky faucet not initialized on this cluster (run the AMM setup)')
  const bytes = new Uint8Array(Buffer.from(info.value.data[0], 'base64').subarray(9, 41))
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += (digits[i] ?? 0) << 8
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
  for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i] ?? 0]
  return out
}

export interface BotHandle {
  runOnce(kind: 'safe' | 'risky'): Promise<'settled' | 'escalated' | 'failed'>
  connect(): { close(): void; isOnline(): boolean }
}

/** Broadcasts a failed transaction for real (skipPreflight) so the block
 * carries a clickable Explorer proof instead of a placeholder. */
async function landFailedTx(
  kit: ReturnType<typeof createKit>,
  tx: Parameters<typeof sendTx>[1],
): Promise<string> {
  const { getBase64EncodedWireTransaction } = await import('@solana/kit')
  const wire = getBase64EncodedWireTransaction(tx)
  const rpc = kit.rpc as unknown as {
    sendTransaction: (
      wire: string,
      config: { skipPreflight?: boolean; encoding?: string },
    ) => { send: () => Promise<string> }
  }
  const signature = await rpc
    .sendTransaction(wire, { skipPreflight: true, encoding: 'base64' })
    .send()
  // Give the block a moment to finalize before the phone opens the link.
  const { setTimeout: sleep } = await import('node:timers/promises')
  await sleep(400)
  return signature
}

export function createBot(keypair: nacl.SignKeyPair): BotHandle {
  const log = (line: string): void => console.log(`[aegis-agent] ${line}`)
  const state: BotState = { pendingChallenges: new Map() }

  const runOnce = async (
    kind: 'safe' | 'risky',
    requestedVault?: string,
  ): Promise<'settled' | 'escalated' | 'failed'> => {
    const kit = createKit(SOLANA_RPC)
    const agent = await agentSigner(keypair)
    try {
      // The requesting vault (from the app's AGENT_RUN) wins — the CLI falls
      // back to .env's VAULT_PUBKEY.
      const vault = requestedVault ?? process.env.VAULT_PUBKEY
      if (!vault) throw new Error('No vault specified — trigger from the app or set VAULT_PUBKEY')
      const context = await buildSwapContext(kit, agent.address, vault, kind, TRADE_AMOUNT)
      log(`run: vault=${context.vaultPda.slice(0, 6)}… nonce=${context.nonce} target=${context.targetMint.slice(0, 6)}… amountIn=${context.amountIn}`)

      // 1) Live CoinGecko attestation from the proxy (fails closed upstream).
      const attestation = await proxy.attest(context.vaultPda, kind === 'risky' ? context.targetMint : context.targetMint)
      log(`attest: ${attestation.riskReport.symbol ?? context.targetMint.slice(0, 6)}… price=$${attestation.riskReport.priceUsd} liquidity=$${attestation.riskReport.poolLiquidityUsd} flags=${JSON.stringify(attestation.riskReport.flags)}`)

      // 2) Ensure escrow + vault dest ATAs exist (own tx when needed).
      await ensureSwapAccounts(kit, agent, context)
      const escrowBefore = (await tokenBalance(kit.rpc, context.escrowAta)) ?? 0n
      if (escrowBefore !== 0n) {
        // Sweep any stale escrow dust back to the vault quote ATA first — the
        // vault requires a provably-empty escrow at begin().
        const vaultQuoteAta = (await findAtaAddress(context.vaultPda, context.quoteMint))[0] as string
        const { buildTokenTransferInstruction } = await import('./precompiles')
        const { appendTransactionMessageInstruction, createTransactionMessage, pipe, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners } = await import('@solana/kit')
        const { value: bh } = await kit.rpc.getLatestBlockhash().send()
        const sweep = pipe(
          createTransactionMessage({ version: 0 }),
          (m) => setTransactionMessageFeePayerSigner(agent.kitSigner, m),
          (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
          (m) => appendTransactionMessageInstruction(buildTokenTransferInstruction({
            source: context.escrowAta,
            destination: vaultQuoteAta,
            authority: agent.address,
            amount: escrowBefore,
          }), m),
        )
        await kit.sendAndConfirm((await signTransactionMessageWithSigners(sweep)) as never, { commitment: 'confirmed' })
        log(`sweep: returned ${escrowBefore} stale escrow quote units to the vault`)
      }

      // 3) Build + broadcast the autonomous flash-guard swap.
      const intent = canonicalIntentBytes({
        vault: context.vaultPda,
        targetMint: context.targetMint,
        quoteMint: context.quoteMint,
        amountIn: context.amountIn,
        minOut: context.minOut,
        nonce: context.nonce,
        expiresAtTs: context.expiresAtTs,
      })
      const tx = await buildGuardedSwapTx(kit, agent, { kind: 'autonomous', attestation, intent, context })
      const outcome = await (async (): Promise<{ settled: string } | { blocked: string; failedTxSig: string | null }> => {
        try {
          return { settled: await sendTx(kit, tx as never) }
        } catch (error) {
          // Kit wraps the runtime reason: the instruction error (with the
          // custom AegisError code) rides in `cause.context`, and the
          // preflight simulation logs in `context.logs`.
          const sim = error as { context?: { logs?: string[] } }
          const cause = (error as { cause?: { context?: { code?: number; logs?: string[] } } }).cause
          const codeHex = cause?.context?.code != null ? `0x${cause.context.code.toString(16)}` : ''
          const message = [
            error instanceof Error ? error.message : String(error),
            codeHex,
            (sim.context?.logs ?? cause?.context?.logs ?? []).join('\n'),
          ]
            .filter(Boolean)
            .join('\n')
          if (/0x1780|HardwareBiometricRequired|0x1783|0x1784|0x1785|0x1786|0x1787|0x1781|0x1782|HardwareBiometric|HolderConcentration|MintableToken|FreezableToken|HoneypotBlocked|OverAutonomousUsdCap|OverHardCap|InsufficientPoolLiquidity/.test(message)) {
            // Land the blocked attempt for REAL (skipPreflight) so the phone's
            // co-sign modal carries a clickable Explorer proof of the block
            // instead of a placeholder.
            const failedSig = await landFailedTx(kit, tx as never).catch(() => null)
            return { blocked: message, failedTxSig: failedSig }
          }
          throw error
        }
      })()

      if ('settled' in outcome) {
        log(`✅ settled onchain: ${outcome.settled}`)
        await proxy.record({
          vaultPubkey: context.vaultPda,
          mode: 'autonomous',
          txSig: outcome.settled,
          status: 'confirmed',
          balanceDelta: `-${Number(context.amountIn) / 1_000_000} quote -> +${Number(context.minOut) / 1_000_000_000} target (raw ${context.minOut})`,
        })
        return 'settled'
      }
      log('🚫 blocked onchain by the vault firewall')
      // Attach the REAL landed failed-tx signature when it exists — the
      // activity feed renders it as a clickable Explorer proof of the block.
      await proxy.record({
        vaultPubkey: context.vaultPda,
        mode: 'blocked',
        status: 'failed',
        reason: outcome.blocked,
        txSig: outcome.failedTxSig ?? undefined,
      })
      const challenge = await proxy.cosignRequest({
        vaultPubkey: context.vaultPda,
        targetMint: context.targetMint,
        quoteMint: context.quoteMint,
        amountInRaw: String(context.amountIn),
        minOutRaw: String(context.minOut),
        nonce: String(context.nonce),
        expiresAtTs: Number(context.expiresAtTs),
        raw128BytesHex: Buffer.from(intent).toString('hex'),
        failedTxSig: outcome.failedTxSig ?? base58Encode(new Uint8Array(64).fill(1)), // real failed tx when landed; placeholder otherwise (rendered honestly by the modal)
        riskReport: attestation.riskReport,
      })
      // Register the pending attempt so COSIGN_SIGNED can rebuild + execute.
      state.pendingChallenges.set(challenge.id, {
        intent,
        context,
        minOut: context.minOut,
        riskReport: attestation.riskReport,
      })
      log(`escalated to phone: challenge ${challenge.id} — waiting for biometric verdict (2 min)`)
      return 'escalated'
    } catch (error) {
      const message = formatAgentError(error)
      log(`error: ${message}`)
      try {
        const vault = process.env.VAULT_PUBKEY
        if (vault) {
          await proxy.record({ vaultPubkey: vault, mode: 'autonomous', status: 'failed', reason: message })
        }
      } catch {
        // Record endpoint down — the onchain state remains the truth.
      }
      return 'failed'
    }
  }

  // The relay worker: listens for AGENT_RUN and co-sign verdicts.
  const connect = (): { close(): void; isOnline(): boolean } => {
    let socket: WebSocket | null = null
    let backoff = 1_000
    let closed = false
    let reconnect: NodeJS.Timeout | null = null

    const open = (): void => {
      if (closed) return
      const url = `${PROXY_URL.replace(/\/$/, '').replace(/^http/, 'ws')}/ws?role=agent`
      const ws = new WebSocket(url)
      socket = ws
      ws.on('open', () => {
        backoff = 1_000
        log('worker connected to relay — online')
      })
      ws.on('message', (raw) => {
        try {
          const event = JSON.parse(String(raw)) as {
            type: string
            vault?: string
            tokenKind?: 'safe' | 'risky'
            id?: string
            secp256r1SigHex?: string
            hardwarePubkeyHex?: string
          }
          if (event.type === 'AGENT_RUN' && event.vault && event.tokenKind) {
            log(`relay: AGENT_RUN ${event.tokenKind} vault=${event.vault.slice(0, 8)}…`)
            void runOnce(event.tokenKind, event.vault)
          } else if (event.type === 'COSIGN_SIGNED' && event.id && event.secp256r1SigHex && event.hardwarePubkeyHex) {
            log(`relay: COSIGN_SIGNED ${event.id.slice(0, 8)}… — executing hardware co-sign`)
            void executeCoSigned(event.id, event.secp256r1SigHex, event.hardwarePubkeyHex)
          } else if (event.type === 'COSIGN_REJECTED' && event.id) {
            log(`relay: COSIGN_REJECTED ${event.id.slice(0, 8)}… — attack rejected by the human`)
            void proxy.record({ vaultPubkey: process.env.VAULT_PUBKEY ?? '', mode: 'blocked', status: 'failed', reason: 'Co-sign rejected by owner (attack)' })
          } else if (event.type === 'COSIGN_EXPIRED' && event.id) {
            log(`relay: COSIGN_EXPIRED ${event.id.slice(0, 8)}…`)
          }
        } catch {
          // Malformed frame — ignore.
        }
      })
      ws.on('close', () => {
        socket = null
        if (!closed) {
          reconnect = setTimeout(open, backoff)
          backoff = Math.min(backoff * 2, 30_000)
        }
      })
      ws.on('error', () => ws.close())
    }
    open()
    return {
      close: () => {
        closed = true
        if (reconnect) clearTimeout(reconnect)
        socket?.close()
      },
      isOnline: () => socket !== null,
    }
  }

  /** Rebuilds the swap with the owner's hardware signature and executes it. */
  async function executeCoSigned(challengeId: string, sigHex: string, pubkeyHex: string): Promise<void> {
    let pending = state.pendingChallenges.get(challengeId)
    if (!pending) {
      // Cold-start recovery: the full attempt lives in the proxy DB — fetch
      // the challenge (any status), rebuild the intent from the persisted
      // raw128 bytes and the context from live onchain state. The target
      // kind comes from the persisted challenge (never assumed).
      log(`cold start: rebuilding challenge ${challengeId.slice(0, 8)}… from the relay DB`)
      const challenge = await proxy.cosignGet(challengeId)
      const kit = createKit(SOLANA_RPC)
      const riskyEnv = process.env.DEVNET_RISKY_MINT?.trim()
      const kind: 'safe' | 'risky' = riskyEnv && challenge.targetMint === riskyEnv ? 'risky' : 'safe'
      const fresh = await buildSwapContext(
        kit,
        loadAgentKeypairAddress(),
        challenge.vaultPubkey,
        kind,
        BigInt(challenge.amountInRaw),
      )
      // The nonce snapshot inside the persisted intent must match the live
      // vault nonce (the blocked attempt did NOT advance it).
      const intent = new Uint8Array(Buffer.from(challenge.raw128BytesHex, 'hex'))
      const view = new DataView(intent.buffer)
      const intentNonce = view.getBigUint64(112, true)
      if (intentNonce !== fresh.nonce) {
        log(`challenge ${challengeId.slice(0, 8)}… is stale (intent nonce ${intentNonce} != vault nonce ${fresh.nonce}) — skipping`)
        return
      }
      pending = { intent, context: fresh, minOut: BigInt(challenge.minOutRaw), riskReport: challenge.riskReport as RiskReport }
      state.pendingChallenges.set(challengeId, pending)
    }
    const kit = createKit(SOLANA_RPC)
    const agent = await agentSigner(keypair)
    try {
      const tx = await buildGuardedSwapTx(kit, agent, {
        kind: 'hardware',
        hardware: { secp256r1SigHex: sigHex, hardwarePubkeyHex: pubkeyHex },
        intent: pending.intent,
        context: pending.context,
      })
      const sig = (await import('@solana/kit')).getSignatureFromTransaction(await (async () => {
        await kit.sendAndConfirm(tx as never, { commitment: 'confirmed' })
        return tx
      })())
      log(`✅ hardware co-sign settled onchain: ${sig}`)
      await proxy.record({
        challengeId,
        vaultPubkey: pending.context.vaultPda,
        mode: 'cosigned',
        txSig: sig,
        status: 'confirmed',
        balanceDelta: `-${Number(pending.context.amountIn) / 1_000_000} quote -> +${Number(pending.minOut) / 1_000_000_000} target (raw ${pending.minOut})`,
      })
    } catch (error) {
      const message = formatAgentError(error)
      log(`hardware co-sign failed: ${message}`)
      await proxy.record({ challengeId, vaultPubkey: pending.context.vaultPda, mode: 'cosigned', status: 'failed', reason: message })
    }
  }

  return { runOnce, connect }
}

function formatAgentError(error: unknown): string {
  const sim = error as { context?: { logs?: string[] }; cause?: { context?: { logs?: string[] } } }
  const logs = sim?.context?.logs ?? sim?.cause?.context?.logs
  if (Array.isArray(logs)) {
    const anchorLine = logs.find((l) => /Error Code:|Error Message:|custom program error:/i.test(l))
    if (anchorLine) return anchorLine.replace(/^Program log:\s*/, '')
  }
  const msg = error instanceof Error ? error.message : String(error)
  return msg.replace(/; Decode this error by running `npx @solana\/errors decode[^`]*`/g, '')
}

export { VAULT_PROGRAM_ID }
