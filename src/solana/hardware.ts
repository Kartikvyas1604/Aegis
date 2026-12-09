/**
 * Hardware biometric signing boundary — the Secp256r1Module.kt (AndroidKeyStore
 * P-256, DER→Low-S, 33B compressed pubkey) is wired in GATE 4. Until the
 * native module ships in the Android build, this surfaces a REAL unavailable
 * error. Fabricating a signature is forbidden (zero-simulation mandate).
 */

export interface HardwareSignature {
  /** 64-byte DER→Low-S normalized signature, hex. */
  secp256r1SigHex: string
  /** 33-byte compressed public key, hex. */
  hardwarePubkeyHex: string
}

export class HardwareSignerUnavailableError extends Error {
  constructor() {
    super('Hardware signer is not available in this build (Secp256r1Module not installed).')
    this.name = 'HardwareSignerUnavailableError'
  }
}

/**
 * Signs the canonical 128-byte co-sign intent with the device's hardware
 * enclave via `SHA256withECDSA` (biometric-gated). Returns the normalized
 * signature + compressed pubkey for the Secp256r1SigVerify precompile.
 */
export async function signIntentWithHardwareChip(_raw128Bytes: Uint8Array): Promise<HardwareSignature> {
  throw new HardwareSignerUnavailableError()
}
