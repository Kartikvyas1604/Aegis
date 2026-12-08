/**
 * Expo public env access. Values are inlined at build time from .env
 * (EXPO_PUBLIC_* only — CoinGecko keys must NEVER live here, spec rule 2).
 */

export function getExpoPublicEnvVariable(name: string): string | undefined {
  const value = (process.env as Record<string, string | undefined>)[name]
  return value && value.length > 0 ? value : undefined
}
