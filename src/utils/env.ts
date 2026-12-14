/**
 * Expo public env access. Values are inlined at build time from .env
 * (EXPO_PUBLIC_* only — CoinGecko keys must NEVER live here, spec rule 2).
 *
 * IMPORTANT: Expo's env inlining is STATIC — `process.env.EXPO_PUBLIC_X`
 * member access is replaced at bundle time, but dynamic `process.env[name]`
 * indexing is NOT (it reads an empty object in release builds). This module
 * therefore lists every public variable explicitly; release builds get real
 * values, dev builds fall back to the live process.env object.
 */

import { Platform } from 'react-native'

const STATIC_ENV = {
  EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID: process.env.EXPO_PUBLIC_AEGIS_VAULT_PROGRAM_ID,
  EXPO_PUBLIC_AMM_PROGRAM_ID: process.env.EXPO_PUBLIC_AMM_PROGRAM_ID,
  EXPO_PUBLIC_ATTESTATION_ORACLE: process.env.EXPO_PUBLIC_ATTESTATION_ORACLE,
  EXPO_PUBLIC_PROXY_LAN_URL: process.env.EXPO_PUBLIC_PROXY_LAN_URL,
  EXPO_PUBLIC_PROXY_URL: process.env.EXPO_PUBLIC_PROXY_URL,
  EXPO_PUBLIC_QUOTE_MINT: process.env.EXPO_PUBLIC_QUOTE_MINT,
  EXPO_PUBLIC_RISKY_MINT: process.env.EXPO_PUBLIC_RISKY_MINT,
  EXPO_PUBLIC_SAFE_TARGET_MINT: process.env.EXPO_PUBLIC_SAFE_TARGET_MINT,
  EXPO_PUBLIC_SOLANA_RPC: process.env.EXPO_PUBLIC_SOLANA_RPC,
} as Record<string, string | undefined>

export function getExpoPublicEnvVariable(name: string): string | undefined {
  const value = STATIC_ENV[name] ?? (process.env as Record<string, string | undefined>)[name]
  return value && value.length > 0 ? value : undefined
}

/** True when running the bundled (release/preview) JS instead of Metro. */
export function isBundledBuild(): boolean {
  return !__DEV__ && Platform.OS === 'android'
}
