import { address, type Address } from '../../../node_modules/@solana/kit/dist/types'
import { getExpoPublicEnvVariable } from '../../utils/env'

/**
 * Seeker Genesis Token (SGT) check — spec §5B1: display a verifiable hardware
 * badge ("Seeker SGT Verified — Priority Guard"). The SGT mint is read from
 * the environment so the check stays real: no mint configured means an honest
 * "unverified" state, never a fabricated badge.
 */

export class SeekerMintNotConfiguredError extends Error {
  constructor() {
    super('Seeker SGT mint is not configured for this build (EXPO_PUBLIC_SEEKER_SGT_MINT).')
    this.name = 'SeekerMintNotConfiguredError'
  }
}

export function getSeekerSgtMint(): Address {
  const raw = getExpoPublicEnvVariable('EXPO_PUBLIC_SEEKER_SGT_MINT')
  if (!raw) throw new SeekerMintNotConfiguredError()
  try {
    return address(raw)
  } catch {
    throw new Error(`EXPO_PUBLIC_SEEKER_SGT_MINT is not a valid Solana address: ${raw}`)
  }
}

export interface SeekerCheckResult {
  /** Whether the SGT mint is even configured for this build. */
  configured: boolean
  /** True only when a real SGT token account exists for the owner. */
  verified: boolean
  /** Token balance of SGT (usually 1 on a Seeker device). */
  balance: number
}
