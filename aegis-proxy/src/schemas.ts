import { z } from 'zod'

/**
 * Strict request validation (spec 4C2) — every route validates its inputs
 * with Zod and returns clean 400 JSON errors `{ error: { code, message } }`.
 */

export const base58Address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Not a valid Solana address')

export const hexString = z.string().regex(/^0x[0-9a-fA-F]+$/, 'Not a hex string')

export const mintQuery = z.object({
  mint: base58Address,
})

export const ohlcvQuery = z.object({
  mint: base58Address,
  limit: z.coerce.number().int().min(1).max(1_000).default(24),
})

export const activityQuery = z.object({
  vault: base58Address,
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

export const vaultSummaryQuery = z.object({
  vault: base58Address,
})

export const attestBody = z.object({
  vault: base58Address,
  mint: base58Address,
})

export const cosignRequestBody = z.object({
  vaultPubkey: base58Address,
  targetMint: base58Address,
  quoteMint: base58Address,
  amountInRaw: z.string().regex(/^\d+$/, 'amountInRaw must be a u64 string'),
  minOutRaw: z.string().regex(/^\d+$/, 'minOutRaw must be a u64 string'),
  nonce: z.string().regex(/^\d+$/, 'nonce must be a u64 string'),
  expiresAtTs: z.number().int().positive(),
  raw128BytesHex: z.string().regex(/^[0-9a-fA-F]{256}$/, 'raw128BytesHex must be exactly 128 bytes (256 hex chars)'),
  failedTxSig: z.string().min(64).max(128).regex(/^[1-9A-HJ-NP-Za-km-z]+$/, 'failedTxSig must be a base58 signature'),
  riskReport: z.any().optional(),
})

export const cosignSubmitBody = z.object({
  id: z.string().uuid(),
  secp256r1SigHex: z.string().regex(/^[0-9a-fA-F]{128}$/, 'secp256r1SigHex must be exactly 64 bytes (128 hex chars)'),
  hardwarePubkeyHex: z.string().regex(/^[0-9a-fA-F]{66}$/, 'hardwarePubkeyHex must be exactly 33 bytes (66 hex chars)'),
})

export const cosignRejectBody = z.object({
  id: z.string().uuid(),
})

export const agentRunBody = z.object({
  vaultPubkey: base58Address,
  tokenKind: z.enum(['safe', 'risky']),
})

export const agentRecordBody = z.object({
  challengeId: z.string().uuid().optional(),
  vaultPubkey: base58Address,
  mode: z.enum(['autonomous', 'blocked', 'cosigned', 'manual']),
  txSig: z.string().min(64).max(128).optional(),
  status: z.enum(['pending', 'confirmed', 'failed']),
  reason: z.string().max(2_000).optional(),
  balanceDelta: z.string().max(200).optional(),
})

export const deviceRegisterBody = z.object({
  vaultPubkey: base58Address,
  pushToken: z.string().min(10).max(1_000),
  pushKind: z.enum(['fcm', 'expo']),
})
