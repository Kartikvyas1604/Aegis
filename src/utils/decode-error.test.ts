import { describe, expect, it } from 'vitest'
import { decodeError } from './decode-error'

describe('decodeError', () => {
  it('decodes @solana/kit -32002 base64 payload containing Anchor InvalidNonce', () => {
    const raw =
      "Solana error #-32002; Decode this error by running `npx @solana/errors decode -- -32002 'X19jb2RlPS0zMjAwMiZhY2NvdW50cz1udWxsJmZlZT0xMDAwMG4maW5uZXJJbnN0cnVjdGlvbnM9bnVsbCZsb2FkZWRBY2NvdW50c0RhdGFTaXplPTY0NDE4NiZsb2FkZWRBZGRyZXNzZXM9bnVsbCZsb2dzPSU1QlByb2dyYW0lMjAzU2J3Q0dTcFFDQkRNTWNEaTdpUU5iM0VUM3VoN2VaaGI0cHY2Mnc3Nlg1dCUyMGludm9rZSUyMCU1QjElNUQlMkMlMjBQcm9ncmFtJTIwbG9nJTNBJTIwSW5zdHJ1Y3Rpb24lM0ElMjBCZWdpbkd1YXJkZWRTd2FwJTJDJTIwUHJvZ3JhbSUyMGxvZyUzQSUyMEFuY2hvckVycm9yJTIwdGhyb3duJTIwaW4lMjBwcm9ncmFtcyUyRmFlZ2lzX3ZhdWx0JTJGc3JjJTJGbGliLnJzJTNBMTg1LiUyMEVycm9yJTIwQ29kZSUzQSUyMEludmFsaWROb25jZS4lMjBFcnJvciUyME51bWJlciUzQSUyMDEyMDI0LiUyMEVycm9yJTIwTWVzc2FnZSUzQSUyME5vbmNlJTIwcmVwbGF5JTIwZGV0ZWN0ZWQlMjAlRTIlODAlOTQlMjByZXBsYXlpbmclMjB0aGUlMjBzYW1lJTIwc3dhcCUyMG5vbmNlJTIwaXMlMjBmb3JiaWRkZW4uJTJDJTIwUHJvZ3JhbSUyMDNTYndDR1NwUUNCRE1NY0RpN2lRTmIzRVQzdWg3ZVpoYjRwdjYydzc2WDV0JTIwY29uc3VtZWQlMjAxMjAxNyUyMG9mJTIwODAwMDAwJTIwY29tcHV0ZSUyMHVuaXRzJTJDJTIwUHJvZ3JhbSUyMDNTYndDR1NwUUNCRE1NY0RpN2lRTmIzRVQzdWg3ZVpoYjRwdjYydzc2WDV0JTIwZmFpbGVkJTNBJTIwY3VzdG9tJTIwcHJvZ3JhbSUyMGVycm9yJTNBJTIwMHgyZWY4JTVEJnBvc3RCYWxhbmNlcz1udWxsJnBvc3RUb2tlbkJhbGFuY2VzPW51bGwmcHJlQmFsYW5jZXM9bnVsbCZwcmVUb2tlbkJhbGFuY2VzPW51bGwmcmVwbGFjZW1lbnRCbG9ja2hhc2g9bnVsbCZyZXR1cm5EYXRhPW51bGwmdW5pdHNDb25zdW1lZD0xMjAxN24='`"
    const decoded = decodeError(raw)
    expect(decoded.title).toBe('Stale request')
    expect(decoded.message).toContain('Replayed intents are rejected')
  })

  it('decodes HardwareBiometricRequired cleanly', () => {
    const decoded = decodeError('AnchorError: HardwareBiometricRequired')
    expect(decoded.title).toBe('Hardware approval required')
  })

  it('does not falsely label errors containing "current" or "different" as Not enough SOL', () => {
    expect(decodeError('Wallet is on a different network').title).not.toBe('Not enough SOL')
    expect(decodeError('The current slot has passed').title).not.toBe('Not enough SOL')
  })

  it('decodes genuine lamport and rent-exemption errors as Not enough SOL', () => {
    expect(decodeError('Transfer: insufficient lamports 0, need 2039280').title).toBe('Not enough SOL')
    expect(decodeError('Transaction results in an account with insufficient funds for rent').title).toBe(
      'Not enough SOL',
    )
    expect(decodeError('Attempt to debit an account but found no record of a prior credit').title).toBe(
      'Not enough SOL',
    )
  })
})
