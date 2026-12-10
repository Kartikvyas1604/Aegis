/**
 * Minimal, correct base58 (Bitcoin alphabet) codec — the only encoding the
 * RiskAttestation parsing needs. No external dependency, fully typed.
 */

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const ALPHABET_MAP: Record<string, number> = {}
for (let i = 0; i < ALPHABET.length; i++) {
  const char = ALPHABET[i]
  if (char !== undefined) ALPHABET_MAP[char] = i
}

export function decode(value: string): Uint8Array {
  const bytes: number[] = [0]
  for (const char of value) {
    const digit = ALPHABET_MAP[char]
    if (digit === undefined) throw new Error(`Invalid base58 character: ${char}`)
    let carry = digit
    for (let i = 0; i < bytes.length; i++) {
      const current = bytes[i] ?? 0
      const total = current * 58 + carry
      bytes[i] = total & 0xff
      carry = Math.floor(total / 256)
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry = Math.floor(carry / 256)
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
      const digit = digits[i] ?? 0
      carry += digit << 8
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
  for (let i = digits.length - 1; i >= 0; i--) output += ALPHABET[digits[i] ?? 0]
  return output
}
