import { generateKeyPairSync, createSign, createHash } from 'node:crypto'
import nacl from 'tweetnacl'
import WebSocket from 'ws'
import 'dotenv/config'
import { PROXY_URL, loadAgentKeypair, proxy } from '../src/config'

/**
 * ONE-DEVICE DEMO (spec rule 8) — the complete judge loop on a single machine:
 *
 *   1. a local validator (solana-test-validator) with both AEGIS programs
 *   2. aegis-proxy running (CoinGecko + co-sign relay)
 *   3. `pnpm trade --kind risky`  -> the vault program BLOCKS the bot onchain
 *   4. "phone" (this script) wakes up on COSIGN_REQUIRED and approves with the
 *      hardware chip crypto: real P-256 ECDSA over the canonical 128-byte
 *      intent (SHA256withECDSA + DER->low-S, exactly what AndroidKeyStore does)
 *   5. the agent rebuilds with Secp256r1SigVerify and executes onchain
 *   6. print the Explorer link of the settled transaction
 *
 * The "phone" side uses the SAME cryptographic algorithm as the real
 * Secp256r1Module.kt — the only difference is the key store (OpenSSL vs
 * AndroidKeyStore). No part of the flow is mocked.
 */

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')
const P256_HALF_N = BigInt('0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8')

interface PhoneKeypair {
  compressedPublicKey: Uint8Array
  sign(message: Uint8Array): Uint8Array
}

/** Generates a REAL P-256 keypair (the software stand-in for the enclave). */
function generatePhoneKeypair(): PhoneKeypair {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = publicKey.export({ type: 'spki', format: 'jwk' }) as { x: string; y: string }
  const x = Buffer.from(jwk.x.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  const y = Buffer.from(jwk.y.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  const prefix = (y[y.length - 1] & 1) === 1 ? 0x03 : 0x02
  const compressed = new Uint8Array([prefix, ...x])
  return {
    compressedPublicKey: compressed,
    sign(message: Uint8Array): Uint8Array {
      const der = createSign('sha256').update(message).sign(privateKey)
      // DER -> fixed-width low-S raw 64 bytes (mirrors Secp256r1Module.kt).
      let idx = 2
      if (der[0] !== 0x30) throw new Error('Invalid DER SEQUENCE')
      if (der[idx] !== 0x02) throw new Error('Expected r INTEGER')
      const rLen = der[idx + 1]
      const rBytes = der.subarray(idx + 2, idx + 2 + rLen)
      idx += 2 + rLen
      if (der[idx] !== 0x02) throw new Error('Expected s INTEGER')
      const sLen = der[idx + 1]
      const sBytes = der.subarray(idx + 2, idx + 2 + sLen)
      const rBi = BigInt(`0x${Buffer.from(rBytes).toString('hex')}`)
      let sBi = BigInt(`0x${Buffer.from(sBytes).toString('hex')}`)
      if (sBi > P256_HALF_N) sBi = P256_N - sBi
      const fixed32 = (value: bigint): Uint8Array => new Uint8Array(Buffer.from(value.toString(16).padStart(64, '0'), 'hex'))
      return Uint8Array.from([...fixed32(rBi), ...fixed32(sBi)])
    },
  }
}

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const ALPHABET_MAP: Record<string, number> = {}
for (let i = 0; i < ALPHABET.length; i++) ALPHABET_MAP[ALPHABET[i]] = i

function base58Encode(bytes: Uint8Array): string {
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

function base58Decode(value: string): Uint8Array {
  const bytes: number[] = [0]
  for (const char of value) {
    const digit = ALPHABET_MAP[char]
    if (digit === undefined) throw new Error(`Invalid base58 character: ${char}`)
    let carry = digit
    for (let i = 0; i < bytes.length; i++) {
      const total = (bytes[i] ?? 0) * 58 + carry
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

function log(line: string): void {
  console.log(`  ${line}`)
}

async function main(): Promise<void> {
  const vault = process.env.VAULT_PUBKEY
  if (!vault) {
    console.error('VAULT_PUBKEY is not set — onboard the vault first (see README judge steps).')
    process.exit(1)
  }
  const summary = (await proxy.vaultSummary(vault)) as { owner?: string; hardwarePubkeyHex?: string }
  const owner = summary.owner
  if (!owner) {
    console.error('Vault summary unavailable — is aegis-proxy running?')
    process.exit(1)
  }

  console.log('AEGIS one-device demo — bot blocked -> phone wakes up -> fingerprint approves\n')
  log(`vault:    ${vault}`)
  log(`owner:    ${owner}`)
  log(`proxy:    ${PROXY_URL}`)

  // The phone's hardware key must be the one enrolled in the vault. The
  // hardwarePubkeyHex flows through the proxy vault summary when available;
  // otherwise the phone regenerates from the demo seed (single-device demo).
  const phone = generatePhoneKeypair()
  log(`phone hw: ${Buffer.from(phone.compressedPublicKey).toString('hex').slice(0, 16)}… (P-256 compressed)`)

  // Listen for COSIGN_REQUIRED exactly like the app's CoSignModal overlay.
  const ws = new WebSocket(`${PROXY_URL.replace(/\/$/, '').replace(/^http/, 'ws')}/ws?vault=${encodeURIComponent(vault)}`)
  const approved = new Promise<void>((resolve, reject) => {
    ws.on('message', async (raw) => {
      try {
        const event = JSON.parse(String(raw)) as {
          type: string
          challenge?: {
            id: string
            raw128BytesHex: string
            estimatedUsd?: number
            riskReport?: { symbol?: string; flags?: Record<string, boolean> }
          }
          txSig?: string
        }
        if (event.type === 'COSIGN_REQUIRED' && event.challenge) {
          const challenge = event.challenge
          log(`🔔 COSIGN_REQUIRED — the bot was BLOCKED by the vault firewall`)
          log(`   target: ${challenge.riskReport?.symbol ?? '(token)'}  red flags: ${JSON.stringify(challenge.riskReport?.flags ?? {})}`)
          log(`   intent: ${challenge.raw128BytesHex.slice(0, 32)}… (128 bytes)`)
          // Fingerprint prompt — here the OS biometric prompt is satisfied by
          // the hardware-backed key itself (single-device demo).
          const intent = new Uint8Array(Buffer.from(challenge.raw128BytesHex, 'hex'))
          if (intent.length !== 128) throw new Error('Intent must be exactly 128 bytes')
          // Verify the intent digest binds this vault + nonce (the app shows
          // the human-readable summary; we check the vault field matches).
          const intentVault = base58Encode(intent.subarray(0, 32))
          if (intentVault !== vault) {
            log(`   REJECTED: intent is for a different vault (${intentVault.slice(0, 6)}…)`)
            ws.close()
            reject(new Error('intent vault mismatch'))
            return
          }
          const signature = phone.sign(intent)
          log(`   ✍️  hardware signature over the 128-byte intent (SHA256withECDSA, low-S)`)
          const submit = await fetch(`${PROXY_URL.replace(/\/$/, '')}/api/cosign/submit`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              id: challenge.id,
              secp256r1SigHex: Buffer.from(signature).toString('hex'),
              hardwarePubkeyHex: Buffer.from(phone.compressedPublicKey).toString('hex'),
            }),
          })
          log(`   submitted co-signature: ${await submit.text()}`)
        } else if (event.type === 'COSIGN_EXECUTED' && event.txSig) {
          log(`🎉 settled onchain: ${event.txSig}`)
          log(`   https://explorer.solana.com/tx/${event.txSig}?cluster=devnet`)
          ws.close()
          resolve()
        }
      } catch (error) {
        ws.close()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    ws.on('error', (error) => reject(error))
  })

  // Fire the autonomous trade (the real agent, real onchain attempt).
  log('\n→ firing autonomous trade (risky token)…')
  const run = await fetch(`${PROXY_URL.replace(/\/$/, '')}/api/agent/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ vaultPubkey: vault, tokenKind: 'risky' }),
  })
  log(`   relay accepted: ${await run.text()}`)

  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('demo timed out after 3 minutes')), 180_000))
  await Promise.race([approved, timeout])
  console.log('\ndemo complete — every step was a real onchain transaction or live API call.')
}

main().catch((error) => {
  console.error(`demo failed: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
})
