/**
 * Hardware-enclave P-256 signing — the JS boundary of the AndroidKeyStore
 * Secp256r1Module (GATE 4). The native side:
 *   1. creates/loads a hardware-backed EC key (STRONGBOX when available),
 *   2. shows the Android BiometricPrompt (BIOMETRIC_STRONG or device credential),
 *   3. signs the exact bytes with SHA256withECDSA,
 *   4. normalizes the DER signature to 64-byte low-S (r||s),
 *   5. exports the 33-byte compressed public key.
 * The app then wraps them into the Secp256r1SigVerify precompile instruction.
 */

import { requireOptionalNativeModule } from 'expo'

export interface HardwareSignature {
  /** 64-byte DER→low-S normalized signature, hex. */
  secp256r1SigHex: string
  /** 33-byte compressed public key, hex. */
  hardwarePubkeyHex: string
}

export interface Secp256r1NativeModule {
  /** True when the device has a hardware-backed P-256 key store available. */
  isAvailable(): Promise<boolean>
  /**
   * Signs the exact message bytes (the canonical 128-byte co-sign intent)
   * with the hardware key after a biometric/credential prompt.
   */
  signIntent(rawBytesHex: string): Promise<HardwareSignature>
}

type NativeModuleShape = Partial<Secp256r1NativeModule> | null

const native = requireOptionalNativeModule('Secp256r1') as NativeModuleShape

function assertNative(): Secp256r1NativeModule {
  if (!native) throw new HardwareSignerUnavailableError()
  return native as Secp256r1NativeModule
}

export function isHardwareSignerAvailable(): boolean {
  return native !== null
}

export class HardwareSignerUnavailableError extends Error {
  constructor() {
    super(
      'Hardware signer is not available in this build (Secp256r1Module not installed) — run `pnpm android:build` to include the native module.',
    )
    this.name = 'HardwareSignerUnavailableError'
  }
}

/**
 * Signs the canonical 128-byte co-sign intent with the device's hardware
 * enclave via `SHA256withECDSA` (biometric-gated). Returns the normalized
 * signature + compressed pubkey for the Secp256r1SigVerify precompile.
 */
export async function signIntentWithHardwareChip(raw128Bytes: Uint8Array): Promise<HardwareSignature> {
  const nativeModule = assertNative()
  if (raw128Bytes.length !== 128) {
    throw new Error(`The co-sign intent must be exactly 128 bytes (got ${raw128Bytes.length})`)
  }
  const hex = Buffer.from(raw128Bytes).toString('hex')
  return nativeModule.signIntent!(hex)
}
