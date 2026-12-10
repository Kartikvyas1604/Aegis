/**
 * Minimal, correct base58 (Bitcoin alphabet) codec — the only encoding the
 * RiskAttestation parsing needs. No external dependency, fully typed.
 */

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const ALPHABET_MAP: Record<string, number> = {}
for (let i = 0; i < ALPHABET.length; i++) ALPHABET_MAP[ALPHABET[i]] = i

export function decode(value: string): Uint8Array {
  const bytes: number[] = [0]
  for (const char of value) {
    const carry = ALPHABET_MAP[char]
    if (carry === undefined) throw new Error(`Invalid base58 character: ${char}`)
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58
      bytes[i] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  // Leading '1' chars encode leading zero bytes.
  for (const char of value) {
    if (char === '1') bytes.push(0)
    else break
  }
  return new Uint8Array(bytes.reverse())
}

export function encode(bytes: Uint8Array): string {
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8
      digits[i] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }
  let output = ''
  for (const byte of bytes) {
    if (byte === 0) output += '1'
    else break
  }
  for (let i = digits.length - 1; i >= 0; i--) output += ALPHABET[digits[i]]
  return output
}
