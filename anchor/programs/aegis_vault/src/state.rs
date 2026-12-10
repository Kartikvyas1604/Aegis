use anchor_lang::prelude::*;

/// Guarded-swap execution mode, stored on the vault while a swap is pending.
pub const MODE_AUTONOMOUS: u8 = 0;
pub const MODE_HARDWARE: u8 = 1;

/// RiskAttestation flag bits (spec §4B).
pub const FLAG_MINTABLE: u8 = 1 << 0;
pub const FLAG_FREEZABLE: u8 = 1 << 1;
pub const FLAG_HONEYPOT: u8 = 1 << 2;

/// Attestations older than 30 seconds fail closed (spec rule 6).
pub const ATTESTATION_MAX_AGE_SECS: i64 = 30;

/// Rolling hard-cap window: one hour (spec rule 5).
pub const HARD_CAP_WINDOW_SECS: i64 = 3_600;

/// Canonical co-sign intent is exactly 128 bytes (spec §3B):
/// vault_pubkey(32) || target_mint(32) || quote_mint(32) ||
/// amount_in(8 LE) || min_out(8 LE) || nonce(8 LE) || expires_at_ts(8 LE i64)
pub const COSIGN_INTENT_LEN: usize = 128;

/// 94-byte RiskAttestation (spec §4B).
pub const ATTESTATION_LEN: usize = 94;

/**
 * The vault PDA — the entire non-custodial firewall state for one wallet.
 *
 * Seeds: `["vault", owner]`. The owner is the MWA (mobile wallet adapter)
 * account. Funds live in vault-owned ATAs; only `withdraw_quote` returns them
 * to the owner, so there is no admin rug path (spec rule 5).
 */
#[account]
pub struct AegisVault {
    /// MWA owner — the only account allowed to withdraw or change policy.
    pub owner: Pubkey,
    /// Quote SPL mint the vault holds (e.g. devnet aUSDC from the AMM faucet).
    pub quote_mint: Pubkey,
    /// Decimals of the quote mint (cached for USD math).
    pub quote_decimals: u8,
    /// 33-byte compressed P-256 public key from the Android hardware enclave.
    pub hardware_pubkey: [u8; 33],
    /// Ed25519 oracle that signs RiskAttestations (the aegis-proxy oracle).
    pub attestation_oracle: Pubkey,
    /// Immutable max quote raw units the bot may deploy per rolling hour.
    /// NOT bypassable by the oracle — exceeding it requires a live Secp256r1
    /// hardware signature (spec rule 5).
    pub hard_cap_quote_per_hour: u64,
    /// Policy: max USD per hour the agent may deploy autonomously (u6 fixed).
    pub max_autonomous_usd_per_hour_e6: u64,
    /// Policy: minimum pool liquidity USD (u6 fixed) for autonomous swaps.
    pub min_pool_liquidity_usd_e6: u64,
    /// Policy: max top-10 holder concentration in basis points.
    pub max_top10_holder_bps: u16,
    /// Policy: block tokens with an active mint authority.
    pub block_mintable: bool,
    /// Policy: block tokens with an active freeze authority.
    pub block_freezable: bool,
    /// Start of the current rolling hard-cap window (unix seconds).
    pub window_start_ts: i64,
    /// Quote raw units already spent inside the current rolling window.
    pub spent_in_window_quote: u64,
    /// True between `begin_guarded_swap` and `finalize_guarded_swap` — only
    /// ever true for the duration of one transaction (atomically reverted
    /// otherwise), because finalize must exist in the same transaction.
    pub pending_swap_active: bool,
    /// Which signer authorized the pending swap (0 autonomous / 1 hardware).
    pub pending_mode: u8,
    /// Nonce of the pending swap (equals `nonce` while pending).
    pub pending_nonce: u64,
    /// Target SPL mint of the pending swap.
    pub pending_dest_mint: Pubkey,
    /// Guaranteed minimum destination tokens (raw) for the pending swap.
    pub pending_min_out: u64,
    /// Destination ATA balance snapshotted before the swap legs ran.
    pub pending_dest_pre_balance: u64,
    /// Executor escrow quote ATA snapshot from begin (finalized account check).
    pub pending_executor_quote_ata: Pubkey,
    /// Amount of quote raw units committed to the pending swap.
    pub pending_amount_in: u64,
    /// Expiry of the pending swap authorization (unix seconds).
    pub pending_expires_at_ts: i64,
    /// Monotonic nonce — `begin_guarded_swap` requires nonce == self.nonce and
    /// finalize increments it, so replaying an old authorization reverts.
    pub nonce: u64,
    pub initialized_at: i64,
    pub bump: u8,
}

impl AegisVault {
    pub const SEED_PREFIX: &'static [u8] = b"vault";

    /// Space in bytes (discriminator + fields) — kept explicit so the client
    /// can pre-compute rent exactly.
    pub const SPACE: usize = 8
        + 32  // owner
        + 32  // quote_mint
        + 1   // quote_decimals
        + 33  // hardware_pubkey
        + 32  // attestation_oracle
        + 8   // hard_cap_quote_per_hour
        + 8   // max_autonomous_usd_per_hour_e6
        + 8   // min_pool_liquidity_usd_e6
        + 2   // max_top10_holder_bps
        + 1   // block_mintable
        + 1   // block_freezable
        + 8   // window_start_ts
        + 8   // spent_in_window_quote
        + 1   // pending_swap_active
        + 1   // pending_mode
        + 8   // pending_nonce
        + 32  // pending_dest_mint
        + 8   // pending_min_out
        + 8   // pending_dest_pre_balance
        + 32  // pending_executor_quote_ata
        + 8   // pending_amount_in
        + 8   // pending_expires_at_ts
        + 8   // nonce
        + 8   // initialized_at
        + 1; // bump

    /// Builds the exact 128-byte canonical co-sign intent bytes.
    ///
    /// This is the byte buffer the Android enclave signs with
    /// `SHA256withECDSA` and the Secp256r1SigVerify precompile verifies
    /// (SHA-256 runs inside both the precompile and the hardware chip — the
    /// raw 128 bytes are compared directly in the verifier, zero double-hash
    /// ambiguity).
    pub fn cosign_intent_bytes(
        vault: &Pubkey,
        target_mint: &Pubkey,
        quote_mint: &Pubkey,
        amount_in: u64,
        min_out: u64,
        nonce: u64,
        expires_at_ts: i64,
    ) -> [u8; COSIGN_INTENT_LEN] {
        let mut out = [0u8; COSIGN_INTENT_LEN];
        out[0..32].copy_from_slice(vault.as_ref());
        out[32..64].copy_from_slice(target_mint.as_ref());
        out[64..96].copy_from_slice(quote_mint.as_ref());
        out[96..104].copy_from_slice(&amount_in.to_le_bytes());
        out[104..112].copy_from_slice(&min_out.to_le_bytes());
        out[112..120].copy_from_slice(&nonce.to_le_bytes());
        out[120..128].copy_from_slice(&expires_at_ts.to_le_bytes());
        out
    }
}

/// USD amount with 6 decimal places (u6 fixed point) — matches the
/// RiskAttestation's `quote_price_usd_e6` / `pool_liquidity_usd_e6` fields.
pub fn raw_amount_to_usd_e6(amount: u64, decimals: u8, price_usd_e6: u64) -> u128 {
    (amount as u128)
        .saturating_mul(price_usd_e6 as u128)
        .saturating_div(10u128.pow(decimals as u32))
}
