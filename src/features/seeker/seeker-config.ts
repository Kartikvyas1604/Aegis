/**
 * Seeker Genesis Token (SGT) — spec §5B1: display a verifiable hardware
 * badge ("Seeker SGT Verified — Priority Guard"). There is NO single SGT
 * mint address: every Seeker device mints its own Token-2022 NFT, and the
 * collection is identified by the onchain GROUP address below (verified
 * constant from Solana Mobile's docs + buildonseeker.com). The check itself
 * runs in use-seeker-check via Solana Mobile's maintained
 * @solana-mobile/skr-genesis-token package, which decodes group membership
 * from mint bytes — never names or off-chain metadata.
 */

/** Verified SGT group mint (Token-2022) — the SGT collection identifier. */
export const SGT_GROUP_ADDRESS = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te'

/** Token-2022 program (SGTs are Token-2022 mints). */
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

export interface SeekerCheckResult {
  /** Whether the SGT check is configured (group address is constant → true). */
  configured: boolean
  /** True only when the wallet really holds a verified SGT on mainnet. */
  verified: boolean
  /** Number of verified SGTs held (a wallet can hold more than one device). */
  balance: number
}
