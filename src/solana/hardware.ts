/**
 * Hardware-enclave P-256 signing — the app boundary for the AndroidKeyStore
 * Secp256r1Module (GATE 4). The native module:
 *   1. creates/loads a hardware-backed EC key (StrongBox when available),
 *   2. shows the Android BiometricPrompt (BIOMETRIC_STRONG or device credential),
 *   3. signs the exact bytes with SHA256withECDSA,
 *   4. normalizes the DER signature to 64-byte low-S (r||s),
 *   5. exports the 33-byte compressed public key.
 * The app then wraps them into the Secp256r1SigVerify precompile instruction.
 */

import {
  isHardwareSignerAvailable as nativeIsAvailable,
  HardwareSignerUnavailableError,
  type HardwareSignature,
} from '../../modules/secp256r1'

export interface HardwareAvailability {
  available: boolean
  reason?: string
}

export function isHardwareSignerAvailable(): boolean {
  return nativeIsAvailable()
}

export { HardwareSignerUnavailableError }
export type { HardwareSignature }

/**
 * Signs the canonical 128-byte co-sign intent with the device's hardware
 * enclave via `SHA256withECDSA` (biometric-gated). Returns the normalized
 * signature + compressed pubkey for the Secp256r1SigVerify precompile.
 */
export async function signIntentWithHardwareChip(raw128Bytes: Uint8Array): Promise<HardwareSignature> {
  // Late-bind the native module so the iOS bundle (which drops the Android
  // native code) still imports this module without crashing.
  const { signIntentWithHardwareChip: nativeSign } = await import('../../modules/secp256r1')
  return nativeSign(raw128Bytes)
}
