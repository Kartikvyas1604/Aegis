/**
 * Hardware-enclave P-256 signing — the JS boundary of the AndroidKeyStore
 * Secp256r1Module (GATE 4). The native side:
 *   1. creates/loads a hardware-backed EC key (STRONGBOX when available),
 *   2. shows the Android BiometricPrompt (BIOMETRIC_STRONG or device credential),
 *   3. signs the exact bytes with SHA256withECDSA,
 *   4. normalizes the DER signature to 64-byte low-S (r||s),
 *   5. exports the 33-byte compressed public key.
 * The app then wraps them into the Secp256r1SigVerify precompile instruction.
 *
 * Contract (mirrors Secp256r1Module.kt):
 *   isAvailable() -> { available, hardwarePubkeyHex, strongBox?, reason? }
 *   signIntent(rawBytesHex, promptTitle, promptSubtitle)
 *     -> { secp256r1SigHex, hardwarePubkeyHex }
 */

import { requireOptionalNativeModule } from 'expo'

export interface HardwareSignature {
  /** 64-byte DER→low-S normalized signature, hex. */
  secp256r1SigHex: string
  /** 33-byte compressed public key, hex. */
  hardwarePubkeyHex: string
}

export interface HardwareAvailability {
  available: boolean
  /** The enrolled 33-byte compressed public key (export does not need auth). */
  hardwarePubkeyHex?: string
  strongBox?: boolean
  reason?: string
}

interface Secp256r1NativeModule {
  isAvailable(): Promise<HardwareAvailability>
  signIntent(rawBytesHex: string, promptTitle: string, promptSubtitle: string): Promise<HardwareSignature>
}

const native = requireOptionalNativeModule('Secp256r1') as Partial<Secp256r1NativeModule> | null

export function isHardwareSignerModuleInstalled(): boolean {
  return native !== null
}

export class HardwareSignerUnavailableError extends Error {
  constructor(message?: string) {
    super(
      message ??
        'Hardware signer is not available in this build (Secp256r1Module not installed) — run `pnpm android:build` to include the native module.',
    )
    this.name = 'HardwareSignerUnavailableError'
  }
}

function assertNative(): Secp256r1NativeModule {
  if (!native?.isAvailable || !native.signIntent) throw new HardwareSignerUnavailableError()
  return native as Secp256r1NativeModule
}

/** Hardware availability + the enrolled compressed public key (no auth needed). */
export async function isHardwareSignerAvailable(): Promise<HardwareAvailability> {
  return assertNative().isAvailable()
}

/**
 * Signs the exact message bytes (the canonical 128-byte co-sign intent) with
 * the hardware key after a biometric/credential prompt.
 */
export async function signIntentWithHardwareChip(
  raw128Bytes: Uint8Array,
  promptTitle = 'Approve with hardware chip',
  promptSubtitle = 'Your hardware key signs this exact trade intent',
): Promise<HardwareSignature> {
  if (raw128Bytes.length !== 128) {
    throw new Error(`The co-sign intent must be exactly 128 bytes (got ${raw128Bytes.length})`)
  }
  const hex = Buffer.from(raw128Bytes).toString('hex')
  return assertNative().signIntent(hex, promptTitle, promptSubtitle)
}

export type { HardwareSignature as HardwareSignatureType }
