/**
 * Hardware-enclave P-256 signing — the app boundary for the AndroidKeyStore
 * Secp256r1Module (GATE 4). The native module:
 *   1. creates/loads a hardware-backed EC key (StrongBox when available),
 *   2. shows the Android BiometricPrompt (BIOMETRIC_STRONG or device credential),
 *   3. signs the exact bytes with SHA256withECDSA,
 *   4. normalizes the DER signature to 64-byte low-S (r||s),
 *   5. exports the 33-byte compressed public key.
 * The app then wraps them into the Secp256r1SigVerify precompile instruction.
 *
 * There is NO software fallback here: on a real Seeker the chip is always
 * present; on an emulator the DEVICE_CREDENTIAL path (PIN) covers it. Honest
 * unavailability surfaces as a thrown error the UI can decode.
 */

import {
  isHardwareSignerAvailable as nativeIsAvailable,
  signIntentWithHardwareChip as nativeSignIntent,
  HardwareSignerUnavailableError,
  type HardwareAvailability,
  type HardwareSignature,
} from '../../modules/secp256r1'

export interface HardwareAvailabilityInfo extends HardwareAvailability {}

export { isHardwareSignerModuleInstalled } from '../../modules/secp256r1'

/** Hardware availability + the enrolled compressed public key (no auth needed). */
export async function getHardwareAvailability(): Promise<HardwareAvailability> {
  return nativeIsAvailable()
}

export { HardwareSignerUnavailableError }
export type { HardwareSignature }

/**
 * Signs the canonical 128-byte co-sign intent with the device's hardware
 * enclave via `SHA256withECDSA` (biometric-gated). Returns the normalized
 * signature + compressed pubkey for the Secp256r1SigVerify precompile.
 */
export async function signIntentWithHardwareChip(
  raw128Bytes: Uint8Array,
  promptTitle?: string,
  promptSubtitle?: string,
): Promise<HardwareSignature> {
  return nativeSignIntent(raw128Bytes, promptTitle, promptSubtitle)
}
