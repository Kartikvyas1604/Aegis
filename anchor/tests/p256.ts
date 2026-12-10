import { createSign, generateKeyPairSync } from 'node:crypto'

/**
 * REAL P-256 (secp256r1) cryptography for the hardware co-sign path — the
 * exact same algorithm the Android enclave's Secp256r1Module.kt uses in
 * production (SHA256withECDSA over the raw 128-byte intent, DER -> low-S
 * 64-byte normalization, 33-byte compressed public key). Node's OpenSSL runs
 * the identical curve — signatures produced here verify against the actual
 * Secp256r1SigVerify precompile onchain.
 */

const P256_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')
const P256_HALF_N = BigInt('0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8')

export interface P256Keypair {
  /** 33-byte compressed public key (0x02/0x03 prefix + X). */
  compressedPublicKey: Uint8Array
  /** Signs a message; returns the 64-byte low-S raw signature (r||s). */
  sign: (message: Uint8Array) => Uint8Array
}

export function generateP256Keypair(): P256Keypair {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })

  // SPKI JWK gives the fixed-width big-endian X/Y coordinates.
  const jwk = publicKey.export({ type: 'spki', format: 'jwk' }) as { x: string; y: string }
  const x = Buffer.from(base64UrlDecode(jwk.x))
  const y = Buffer.from(base64UrlDecode(jwk.y))
  const prefix = (y[y.length - 1] & 1) === 1 ? 0x03 : 0x02
  const compressedPublicKey = new Uint8Array([prefix, ...x])

  return {
    compressedPublicKey,
    sign: (message: Uint8Array): Uint8Array => {
      // SHA256withECDSA: SHA-256 runs inside the signer — the same way the
      // Secp256r1SigVerify precompile hashes message bytes internally.
      const der = createSign('sha256').update(message).sign(privateKey)
      return derToLowSRaw64(new Uint8Array(der))
    },
  }
}

/** DER SEQUENCE -> fixed-width low-S raw 64 bytes (mirrors Secp256r1Module.kt). */
export function derToLowSRaw64(der: Uint8Array): Uint8Array {
  if (der.length < 8 || der[0] !== 0x30) throw new Error('Invalid DER SEQUENCE')
  let idx = 2
  if (der[idx] !== 0x02) throw new Error('Expected r INTEGER')
  const rLen = der[idx + 1]
  const rBytes = der.slice(idx + 2, idx + 2 + rLen)
  idx += 2 + rLen
  if (der[idx] !== 0x02) throw new Error('Expected s INTEGER')
  const sLen = der[idx + 1]
  const sBytes = der.slice(idx + 2, idx + 2 + sLen)

  const rBi = BigInt(`0x${Buffer.from(rBytes).toString('hex')}`)
  let sBi = BigInt(`0x${Buffer.from(sBytes).toString('hex')}`)
  if (sBi > P256_HALF_N) {
    sBi = P256_N - sBi
  }
  return concat(fixed32(rBi), fixed32(sBi))
}

function fixed32(value: bigint): Uint8Array {
  const hex = value.toString(16).padStart(64, '0')
  return new Uint8Array(Buffer.from(hex, 'hex'))
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function base64UrlDecode(input: string): Uint8Array {
  return new Uint8Array(Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/'), 'base64'))
}
