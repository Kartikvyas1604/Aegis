import { getProgramDerivedAddress, getU8Encoder, getU16Encoder, getU32Encoder, getU64Encoder, type Instruction } from '@solana/kit'

/**
 * Real wire-format builders for the Solana signature-verify precompiles and
 * the SPL Token / System instructions the tests need. These are the EXACT
 * byte layouts the onchain precompiles and programs parse — no libraries,
 * no shortcuts, no mocks.
 */

export const ED25519_PROGRAM_ID = 'Ed25519SigVerify111111111111111111111111111'
export const SECP256R1_PROGRAM_ID = 'Secp256r1SigVerify1111111111111111111111111'
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111'

const u16 = getU16Encoder()
const u32 = getU32Encoder()
const u8 = getU8Encoder()
const u64 = getU64Encoder()

function concat(...parts: Uint8Array[]): Uint8Array {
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
 * Signature-verify precompile instruction data (shared by Ed25519 and
 * Secp256r1 — Agave wire format, parsed by aegis_vault's introspection):
 *
 * [0..2] num_signatures u16 (=1) | [2..4] padding u16 (=0)
 * [4..6] signature_offset | [6..8] signature_ix (0xFFFF = self)
 * [8..10] public_key_offset | [10..12] public_key_ix (0xFFFF = self)
 * [12..14] message_offset | [14..16] message_length | [16..18] message_ix
 * then the raw signature / public key / message bytes at those offsets.
 */
export function buildSignatureVerifyInstruction(input: {
  programId: string
  signature: Uint8Array
  publicKey: Uint8Array
  message: Uint8Array
}): Instruction {
  const sigOffset = 18
  const pkOffset = sigOffset + input.signature.length
  const msgOffset = pkOffset + input.publicKey.length
  const header = new Uint8Array(18)
  const view = new DataView(header.buffer)
  view.setUint16(0, 1, true)
  view.setUint16(2, 0, true)
  view.setUint16(4, sigOffset, true)
  view.setUint16(6, 0xffff, true)
  view.setUint16(8, pkOffset, true)
  view.setUint16(10, 0xffff, true)
  view.setUint16(12, msgOffset, true)
  view.setUint16(14, input.message.length, true)
  view.setUint16(16, 0xffff, true)
  const data = concat(header, input.signature, input.publicKey, input.message)
  return { programAddress: input.programId as never, accounts: [], data }
}

export function buildEd25519SigVerifyInstruction(input: {
  signature: Uint8Array // 64 bytes (r||s)
  publicKey: Uint8Array // 32 bytes
  message: Uint8Array
}): Instruction {
  return buildSignatureVerifyInstruction({
    programId: ED25519_PROGRAM_ID,
    signature: input.signature,
    publicKey: input.publicKey,
    message: input.message,
  })
}

export function buildSecp256r1SigVerifyInstruction(input: {
  signature: Uint8Array // 64 bytes raw (r||s, low-S normalized)
  publicKey: Uint8Array // 33 bytes compressed
  message: Uint8Array // raw message bytes (precompile SHA-256s internally)
}): Instruction {
  return buildSignatureVerifyInstruction({
    programId: SECP256R1_PROGRAM_ID,
    signature: input.signature,
    publicKey: input.publicKey,
    message: input.message,
  })
}

// ---------------------------------------------------------------------------
// SPL Token + System raw instruction builders (borsh wire formats)
// ---------------------------------------------------------------------------

/** system::create_account(0x00): u32 tag + space + lamports */
export function buildCreateAccountInstruction(input: {
  payer: string
  newAccount: string
  space: number
  lamports: bigint
}): Instruction {
  return {
    programAddress: SYSTEM_PROGRAM_ID as never,
    accounts: [
      { address: input.payer as never, role: 3 /* writable + signer */ },
      { address: input.newAccount as never, role: 1 /* writable */ },
    ],
    data: concat(u32(0), u32(input.space), u64(input.lamports)),
  }
}

/** token::initialize_account3 (18): u8 tag + owner */
export function buildInitializeAccount3Instruction(input: {
  account: string
  mint: string
  owner: string
}): Instruction {
  return {
    programAddress: TOKEN_PROGRAM_ID as never,
    accounts: [{ address: input.account as never, role: 1 }],
    data: concat(u8(18), base58ToBytes(input.owner)),
  }
}

/**
 * associated_token_program::create_idempotent (1): funding payer, ATA, owner,
 * mint, system, token. The ATA address is a PDA of the ATA program so no
 * extra signature is required — this creates the EMPTY escrow the flash
 * guard needs (agent's dedicated quote account, balance exactly 0).
 */
export function buildCreateAtaInstruction(input: {
  payer: string
  ata: string
  owner: string
  mint: string
}): Instruction {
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
    data: u8(1),
  }
}


/** token::transfer (3): u8 tag + amount */
export function buildTokenTransferInstruction(input: {
  source: string
  destination: string
  authority: string
  amount: bigint
  /** authority is a program PDA that signs via invoke_signed (set signer seeds count) */
  pdaSignerSeeds?: number
}): Instruction {
  const accounts = [
    { address: input.source as never, role: 1 },
    { address: input.destination as never, role: 1 },
    { address: input.authority as never, role: input.pdaSignerSeeds ? 2 : 3 },
  ]
  return {
    programAddress: TOKEN_PROGRAM_ID as never,
    accounts,
    data: concat(u8(3), u64(input.amount)),
  }
}

/** token::mint_to (7): u8 tag + amount */
export function buildMintToInstruction(input: {
  mint: string
  destination: string
  authority: string
  amount: bigint
}): Instruction {
  return {
    programAddress: TOKEN_PROGRAM_ID as never,
    accounts: [
      { address: input.mint as never, role: 1 },
      { address: input.destination as never, role: 1 },
      { address: input.authority as never, role: 2 /* PDA CPI signer */ },
    ],
    data: concat(u8(7), u64(input.amount)),
  }
}

/**
 * SPL associated token account address = PDA over [owner, tokenProgram, mint]
 * seeds on the ATA program.
 */
export async function findAtaAddress(input: {
  owner: string
  mint: string
}): Promise<[string, number]> {
  return getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ID as never,
    seeds: [
      base58ToBytes(input.owner),
      base58ToBytes(TOKEN_PROGRAM_ID),
      base58ToBytes(input.mint),
    ],
  })
}

export function base58ToBytes(value: string): Uint8Array {
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const map: Record<string, number> = {}
  for (let i = 0; i < ALPHABET.length; i++) map[ALPHABET[i]] = i
  const bytes: number[] = [0]
  for (const char of value) {
    let carry = map[char]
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
  for (const char of value) {
    if (char === '1') bytes.push(0)
    else break
  }
  return new Uint8Array(bytes.reverse())
}
