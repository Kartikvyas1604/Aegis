/**
 * Real wire-format builders for the Solana signature-verify precompiles and
 * the SPL Token / System / ATA instructions the agent needs. These are the
 * EXACT byte layouts the onchain precompiles and programs parse — identical
 * to the ones verified in the anchor test suite.
 */

import {
  getAddressEncoder,
  getProgramDerivedAddress,
  getU8Encoder,
  getU32Encoder,
  getU64Encoder,
  type Instruction,
} from '@solana/kit'
import type { ReadonlyUint8Array } from '@solana/codecs-core'

export const ED25519_PROGRAM_ID = 'Ed25519SigVerify111111111111111111111111111'
export const VAULT_PROGRAM_ID = '3SbwCGSpQCBDMMcDi7iQNb3ET3uh7eZhb4pv62w76X5t'
export const AMM_PROGRAM_ID = 'DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe'

export const SECP256R1_PROGRAM_ID = 'Secp256r1SigVerify1111111111111111111111111'
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111'

const u8 = getU8Encoder()
const u32 = getU32Encoder()
const u64 = getU64Encoder()

function concat(...parts: Array<Uint8Array | ReadonlyUint8Array>): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/**
 * Signature-verify precompile instruction data (Agave wire format, parsed by
 * aegis_vault's introspection): 16-byte header (num_signatures u8, padding u8,
 * then u16 LE offset/index pairs), followed by public key, signature, message.
 */
export function buildSignatureVerifyInstruction(input: {
  programId: string
  signature: Uint8Array
  publicKey: Uint8Array
  message: Uint8Array
}): Instruction {
  const message = Uint8Array.from(input.message)
  const signature = Uint8Array.from(input.signature)
  const publicKey = Uint8Array.from(input.publicKey)
  const headerLen = 16
  const pkOffset = headerLen
  const sigOffset = pkOffset + input.publicKey.length
  const msgOffset = sigOffset + input.signature.length
  const header = new Uint8Array(headerLen)
  const view = new DataView(header.buffer)
  view.setUint8(0, 1)
  view.setUint8(1, 0)
  view.setUint16(2, sigOffset, true)
  view.setUint16(4, 0xffff, true)
  view.setUint16(6, pkOffset, true)
  view.setUint16(8, 0xffff, true)
  view.setUint16(10, msgOffset, true)
  view.setUint16(12, input.message.length, true)
  view.setUint16(14, 0xffff, true)
  const data = concat(header, input.publicKey, input.signature, input.message)
  return { programAddress: input.programId as never, accounts: [], data }
}

export function buildEd25519SigVerifyInstruction(input: {
  signature: Uint8Array
  publicKey: Uint8Array
  message: Uint8Array
}): Instruction {
  return buildSignatureVerifyInstruction({ programId: ED25519_PROGRAM_ID, ...input })
}

export function buildSecp256r1SigVerifyInstruction(input: {
  signature: Uint8Array
  publicKey: Uint8Array
  message: Uint8Array
}): Instruction {
  return buildSignatureVerifyInstruction({ programId: SECP256R1_PROGRAM_ID, ...input })
}

/** associated_token_program::create_idempotent — creates the escrow/dest ATA. */
export function buildCreateAtaInstruction(input: { payer: string; ata: string; owner: string; mint: string }): Instruction {
  return {
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ID as never,
    accounts: [
      { address: input.payer as never, role: 3 },
      { address: input.ata as never, role: 1 },
      { address: input.owner as never, role: 0 },
      { address: input.mint as never, role: 0 },
      { address: SYSTEM_PROGRAM_ID as never, role: 0 },
      { address: TOKEN_PROGRAM_ID as never, role: 0 },
    ],
    data: u8.encode(1),
  }
}

export async function findAtaAddress(owner: string, mint: string): Promise<[string, number]> {
  const [ata, bump] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ID as never,
    seeds: [
      getAddressEncoder().encode(owner as never),
      getAddressEncoder().encode(TOKEN_PROGRAM_ID as never),
      getAddressEncoder().encode(mint as never),
    ],
  })
  return [ata, bump]
}

/** Minimal base58 codec (Bitcoin alphabet) for key/attestation handling. */
/** Alias used by pubkey-ordering helpers (decoded bytes, big-endian). */
export function base58ToBytes(value: string): Uint8Array {
  return base58Decode(value)
}

export function base58Decode(value: string): Uint8Array {
  const bytes: number[] = [0]
  for (const char of value) {
    const digit = BASE58_MAP[char]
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
  for (const char of value) {
    if (char === '1') bytes.push(0)
    else break
  }
  return new Uint8Array(bytes.reverse())
}

export function base58Encode(bytes: Uint8Array): string {
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      const current = digits[i] ?? 0
      carry += current << 8
      digits[i] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }
  let out = ''
  for (const byte of bytes) {
    if (byte === 0) out += '1'
    else break
  }
  for (let i = digits.length - 1; i >= 0; i--) out += BASE58_ALPHABET[digits[i] ?? 0]
  return out
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BASE58_MAP: Record<string, number> = {}
for (let i = 0; i < BASE58_ALPHABET.length; i++) {
  const char = BASE58_ALPHABET[i]
  if (char !== undefined) BASE58_MAP[char] = i
}


/** token::transfer (3) — used to sweep unspent escrow dust back to the vault. */
export function buildTokenTransferInstruction(input: {
  source: string
  destination: string
  authority: string
  amount: bigint
}): Instruction {
  return {
    programAddress: TOKEN_PROGRAM_ID as never,
    accounts: [
      { address: input.source as never, role: 1 },
      { address: input.destination as never, role: 1 },
      { address: input.authority as never, role: 3 },
    ],
    data: concat(u8.encode(3), u64.encode(input.amount as unknown as bigint)),
  }
}
