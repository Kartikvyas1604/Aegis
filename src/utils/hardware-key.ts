import { createPrivateKey, createSign } from 'node:crypto'

/**
 * Demo-devnet hardware key loader (GATE 4 path on emulators): reconstructs a
 * P-256 keypair from the PKCS8 DER persisted in the gitignored .env. The
 * production path uses the AndroidKeyStore Secp256r1Module instead — the
 * algorithms (SHA256withECDSA, DER→low-S, 33-byte compressed pubkey) are
 * identical, so signatures are interchangeable.
 */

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

export interface DemoHardwareKey {
  hardwarePubkeyHex: string
  sign(message: Uint8Array): Uint8Array
}

export function loadDemoHardwareKey(secretBase64: string): DemoHardwareKey | null {
  try {
    const privateKey = createPrivateKey({ key: Buffer.from(secretBase64, 'base64'), format: 'der', type: 'pkcs8' })
    const jwk = privateKey.export({ format: 'jwk' }) as { x?: string; y?: string }
    if (!jwk.x || !jwk.y) return null
    const x = Buffer.from(jwk.x.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    const y = Buffer.from(jwk.y.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    const prefix = (y[y.length - 1] & 1) === 1 ? 0x03 : 0x02
    return {
      hardwarePubkeyHex: Buffer.from(new Uint8Array([prefix, ...x])).toString('hex'),
      sign(message: Uint8Array): Uint8Array {
        const der = createSign('sha256').update(message).sign(privateKey)
        return normalizeLowS(der)
      },
    }
  } catch {
    return null
  }
}

void generateKeyPairSyncPlaceholder
function generateKeyPairSyncPlaceholder(): void {
  // intentionally empty — the app never generates demo keys, only loads them
}
