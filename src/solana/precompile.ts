import {
  getAddressEncoder,
  getProgramDerivedAddress,
  getU8Encoder,
  getU16Encoder,
  getU32Encoder,
  getU64Encoder,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit'
import type { ReadonlyUint8Array } from '@solana/codecs-core'

/**
 * Real wire-format builders for the Solana signature-verify precompiles and
 * the SPL Token / System / ATA instructions the app needs. Byte layouts are
 * the exact Agave formats the onchain precompiles and AEGIS programs parse —
 * identical to the ones proven by the anchor adversarial test suite.
 */

export const ED25519_PROGRAM_ID = 'Ed25519SigVerify111111111111111111111111111'
export const SECP256R1_PROGRAM_ID = 'Secp256r1SigVerify1111111111111111111111111'
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111'

const u8 = getU8Encoder()
const u16 = getU16Encoder()
const u32 = getU32Encoder()
const u64 = getU64Encoder()

function concat(...parts: (Uint8Array | ReadonlyUint8Array)[]): Uint8Array {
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
 * then u16 LE offset/index pairs), then public key, signature, message bytes.
 */
export function buildSignatureVerifyInstruction(input: {
  programId: string
  signature: Uint8Array
  publicKey: Uint8Array
  message: Uint8Array
}): Instruction {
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

export function buildSecp256r1SigVerifyInstruction(input: {
  signature: Uint8Array
  publicKey: Uint8Array
  message: Uint8Array
}): Instruction {
  return buildSignatureVerifyInstruction({ programId: SECP256R1_PROGRAM_ID, ...input })
}

export function buildEd25519SigVerifyInstruction(input: {
  signature: Uint8Array
  publicKey: Uint8Array
  message: Uint8Array
}): Instruction {
  return buildSignatureVerifyInstruction({ programId: ED25519_PROGRAM_ID, ...input })
}

/** associated_token_program::create_idempotent — creates the swap escrow ATA. */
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
    data: u8.encode(1),
  }
}

/**
 * System CreateAccount — funds + creates a fresh account owned by
 * `ownerProgram` (System enum 0: lamports u64 + space u64 + owner 32B,
 * accounts [from (payer), to (new), ownerProgram]). The new account's
 * keypair signs locally: pass it as a kit KeyPairSigner and it rides on the
 * account in the resolved-signer format Anchor's builders emit
 * ({ address, role, signer }), which kit's message compiler reads.
 */
export function buildSystemCreateAccountInstruction(input: {
  payer: string
  newAccount: KeyPairSigner
  space: number
  lamports: bigint
  ownerProgram: string
}): Instruction {
  const data = new Uint8Array(52)
  const view = new DataView(data.buffer)
  view.setUint32(0, 0, true) // SystemInstruction::CreateAccount
  view.setBigUint64(4, input.lamports, true)
  view.setBigUint64(12, BigInt(input.space), true)
  data.set(getAddressEncoder().encode(input.ownerProgram as never), 20)
  return {
    programAddress: SYSTEM_PROGRAM_ID as never,
    accounts: [
      { address: input.payer as never, role: 3 },
      { address: input.newAccount.address as never, role: 3, signer: input.newAccount },
      { address: input.ownerProgram as never, role: 0 },
    ] as never,
    data,
  } as never as Instruction
}

/** Token InitializeAccount3 (enum 18): owner 32B, accounts [account, mint, owner]. */
export function buildInitializeAccount3Instruction(input: {
  account: string
  mint: string
  owner: string
}): Instruction {
  const data = new Uint8Array(1 + 32)
  data[0] = 18
  data.set(getAddressEncoder().encode(input.owner as never), 1)
  return {
    programAddress: TOKEN_PROGRAM_ID as never,
    accounts: [
      { address: input.account as never, role: 1 },
      { address: input.mint as never, role: 0 },
      { address: input.owner as never, role: 0 },
    ],
    data,
  } as never as Instruction
}

/** Token CloseAccount (enum 9): rent returns to destination; authority = owner. */
export function buildCloseAccountInstruction(input: {
  account: string
  destination: string
  owner: string
}): Instruction {
  return {
    programAddress: TOKEN_PROGRAM_ID as never,
    accounts: [
      { address: input.account as never, role: 1 },
      { address: input.destination as never, role: 1 },
      { address: input.owner as never, role: 2 },
    ],
    data: u8.encode(9),
  } as never as Instruction
}

/** SPL associated token account address = PDA over [owner, tokenProgram, mint]. */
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

export { u8, u16, u32, u64, concat }
