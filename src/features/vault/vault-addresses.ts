import {
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  getUtf8Encoder,
  type Address,
} from '@solana/kit'
import { getExpoPublicEnvVariable } from '../../utils/env'

/**
 * AegisVault program binding. The program id comes from the environment so
 * devnet deployments (GATE 2) can be swapped without touching code. PDA
 * derivation is offline computation — real addresses, no mocks.
 */

export class VaultProgramNotConfiguredError extends Error {
  constructor() {
    super('AegisVault program address is not configured for this build (EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID).')
    this.name = 'VaultProgramNotConfiguredError'
  }
}

export function getVaultProgramId(): Address {
  const raw = getExpoPublicEnvVariable('EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID')
  if (!raw) throw new VaultProgramNotConfiguredError()
  try {
    return address(raw)
  } catch {
    throw new Error(`EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID is not a valid Solana address: ${raw}`)
  }
}

/** Quote mint held by the vault. Defaults to native SOL when unset. */
export function getQuoteMint(): Address | null {
  const raw = getExpoPublicEnvVariable('EXPO_PUBLIC_QUOTE_MINT')
  if (!raw) return null
  try {
    return address(raw)
  } catch {
    throw new Error(`EXPO_PUBLIC_QUOTE_MINT is not a valid Solana address: ${raw}`)
  }
}

/** Devnet demo mints with REAL AMM pools (guarded-swap targets). */
export function getRiskyMint(): Address | null {
  return getOptionalMint('EXPO_PUBLIC_RISKY_MINT')
}

/** The "safe" agent target — second devnet AMM pool, CoinGecko-mapped to WIF. */
export function getSafeTargetMint(): Address | null {
  return getOptionalMint('EXPO_PUBLIC_SAFE_TARGET_MINT')
}

function getOptionalMint(envName: string): Address | null {
  const raw = getExpoPublicEnvVariable(envName)
  if (!raw) return null
  try {
    return address(raw)
  } catch {
    throw new Error(`${envName} is not a valid Solana address: ${raw}`)
  }
}

/**
 * Vault PDA: seeds `["vault", owner]` (Anchor convention — keep in step with
 * aegis_vault/src/lib.rs when GATE 2 lands).
 */
export async function findVaultPda(owner: Address): Promise<readonly [Address, number]> {
  return getProgramDerivedAddress({
    programAddress: getVaultProgramId(),
    seeds: [getUtf8Encoder().encode('vault'), getAddressEncoder().encode(owner)],
  })
}
