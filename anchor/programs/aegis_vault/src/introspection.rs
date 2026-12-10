use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;
use solana_instructions_sysvar::{
    load_current_index_checked, load_instruction_at_checked,
};
use solana_sha256_hasher::hash;

/// Exact precompile program ids (spec §3A — do not change).
pub const SECP256R1_ID: Pubkey = pubkey!("Secp256r1SigVerify1111111111111111111111111");
pub const ED25519_ID: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");

/// Both signature-verify precompiles (Secp256r1SigVerify and Ed25519SigVerify)
/// share this exact wire format, written by the Agave ed25519/secp256r1
/// precompiles and constructed byte-for-byte by our client builders:
///
/// ```text
/// [0..2]   num_signatures        u16 LE   (== 1 — we enforce exactly one)
/// [2..4]   padding               u16 LE   (must be 0)
/// [4..6]   signature_offset      u16 LE   (offset into THIS instruction data)
/// [6..8]   signature_ix_index    u16 LE   (u16::MAX = this instruction)
/// [8..10]  public_key_offset     u16 LE
/// [10..12] public_key_ix_index   u16 LE   (u16::MAX = this instruction)
/// [12..14] message_offset        u16 LE
/// [14..16] message_length        u16 LE
/// [16..18] message_ix_index      u16 LE   (u16::MAX = this instruction)
/// then: signature bytes, public key bytes, message bytes at the offsets.
/// ```
///
/// Every field is verified against the onchain expectation: the signature,
/// public key and message must live in the precompile instruction itself
/// (`*_ix_index == u16::MAX` or the precompile's own index), so a swap cannot
/// launder a signature from another instruction in the transaction.

const HEADER_LEN: usize = 18;

struct PrecompileFields {
    sig_ix: u16,
    pk_off: usize,
    pk_ix: u16,
    pk_len: usize,
    msg_off: usize,
    msg_len: usize,
    msg_ix: u16,
}

/// Parses + bounds-checks the shared precompile header. Returns the offsets
/// and self-checks that the sig/pk/message all live inside this instruction.
fn parse_precompile_header(
    data: &[u8],
    self_idx: u16,
    expected_pk_len: usize,
) -> Result<PrecompileFields> {
    require!(data.len() >= HEADER_LEN, crate::errors::AegisError::InvalidPrecompileData);
    // num_signatures == 1 (LE u16) — multi-signature bundles are rejected so
    // a verifier cannot be confused by a decoy signature entry.
    require!(data[0] == 1 && data[1] == 0, crate::errors::AegisError::InvalidPrecompileData);
    // padding must be zero per the Agave precompile wire spec.
    require!(data[2] == 0 && data[3] == 0, crate::errors::AegisError::InvalidPrecompileData);

    let sig_off = u16::from_le_bytes([data[4], data[5]]) as usize;
    let sig_ix = u16::from_le_bytes([data[6], data[7]]);
    let pk_off = u16::from_le_bytes([data[8], data[9]]) as usize;
    let pk_ix = u16::from_le_bytes([data[10], data[11]]);
    let msg_off = u16::from_le_bytes([data[12], data[13]]) as usize;
    let msg_len = u16::from_le_bytes([data[14], data[15]]) as usize;
    let msg_ix = u16::from_le_bytes([data[16], data[17]]);

    // Self-contained data: the signature/public key/message must live in the
    // precompile instruction itself (u16::MAX == "this instruction", or the
    // precompile's explicit index in the transaction). Combined with the
    // offset bounds below this prevents laundering data across instructions.
    require!(
        (sig_ix == u16::MAX || sig_ix == self_idx)
            && (pk_ix == u16::MAX || pk_ix == self_idx)
            && (msg_ix == u16::MAX || msg_ix == self_idx),
        crate::errors::AegisError::InvalidPrecompileData
    );

    // Tight bounds so slicing below can never panic or read foreign data.
    require!(
        sig_off.checked_add(64).is_some_and(|end| end <= data.len()),
        crate::errors::AegisError::InvalidPrecompileData
    );
    require!(
        pk_off.checked_add(expected_pk_len).is_some_and(|end| end <= data.len()),
        crate::errors::AegisError::InvalidPrecompileData
    );
    require!(
        msg_off.checked_add(msg_len).is_some_and(|end| end <= data.len()),
        crate::errors::AegisError::InvalidPrecompileData
    );
    require!(msg_len > 0, crate::errors::AegisError::InvalidPrecompileData);

    Ok(PrecompileFields { sig_ix, pk_off, pk_ix, pk_len: expected_pk_len, msg_off, msg_len, msg_ix })
}

/// Verifies ix[current - 1] is a Secp256r1SigVerify precompile whose 33-byte
/// compressed public key equals `expected_pubkey` and whose message bytes
/// equal `expected_message` (the raw 128-byte canonical intent).
///
/// The precompile already proved the ECDSA-P256 signature is valid over
/// SHA-256(message) before our program runs — here we bind that proof to the
/// exact hardware key and exact intent bytes (spec §3B).
pub fn verify_secp256r1_preceding_ix(
    instructions_sysvar: &AccountInfo,
    expected_pubkey: &[u8; 33],
    expected_message: &[u8],
) -> Result<()> {
    let current_idx = load_current_index_checked(instructions_sysvar)?;
    require!(current_idx > 0, crate::errors::AegisError::MissingPrecompileIx);
    let pre_idx = (current_idx - 1) as usize;
    let ix: Instruction = load_instruction_at_checked(pre_idx, instructions_sysvar)?;
    require_keys_eq!(ix.program_id, SECP256R1_ID, crate::errors::AegisError::InvalidPrecompileProgram);

    let fields = parse_precompile_header(&ix.data, pre_idx as u16, 33)?;

    // 33-byte compressed key must be the vault's enrolled hardware key.
    let pk: &[u8; 33] = ix.data[fields.pk_off..fields.pk_off + 33]
        .try_into()
        .map_err(|_| error!(crate::errors::AegisError::InvalidPrecompileData))?;
    require!(pk == expected_pubkey, crate::errors::AegisError::HardwareKeyMismatch);

    // Message bytes must be byte-identical to the canonical intent — the
    // signature is therefore a signature over exactly this swap's vault, mint,
    // amount, min-out, nonce and expiry.
    let msg = &ix.data[fields.msg_off..fields.msg_off + fields.msg_len];
    require!(msg.len() == expected_message.len(), crate::errors::AegisError::IntentMismatch);
    require!(msg == expected_message, crate::errors::AegisError::IntentMismatch);
    Ok(())
}

/// Verifies ix[current - 1] is an Ed25519SigVerify precompile signed by the
/// registered oracle over the exact 94-byte RiskAttestation, and returns the
/// attestation bytes for policy evaluation (spec §4B).
pub fn verify_ed25519_preceding_ix(
    instructions_sysvar: &AccountInfo,
    expected_oracle: &[u8; 32],
) -> Result<[u8; 94]> {
    let current_idx = load_current_index_checked(instructions_sysvar)?;
    require!(current_idx > 0, crate::errors::AegisError::MissingPrecompileIx);
    let pre_idx = (current_idx - 1) as usize;
    let ix: Instruction = load_instruction_at_checked(pre_idx, instructions_sysvar)?;
    require_keys_eq!(ix.program_id, ED25519_ID, crate::errors::AegisError::InvalidPrecompileProgram);

    let fields = parse_precompile_header(&ix.data, pre_idx as u16, 32)?;

    // Exactly the 94-byte attestation schema — nothing shorter can smuggle in
    // a subset of the risk fields.
    require!(
        fields.msg_len == crate::state::ATTESTATION_LEN,
        crate::errors::AegisError::InvalidAttestationLength
    );

    let pk: &[u8; 32] = ix.data[fields.pk_off..fields.pk_off + 32]
        .try_into()
        .map_err(|_| error!(crate::errors::AegisError::InvalidPrecompileData))?;
    require!(pk == expected_oracle, crate::errors::AegisError::OracleKeyMismatch);

    let mut out = [0u8; crate::state::ATTESTATION_LEN];
    out.copy_from_slice(&ix.data[fields.msg_off..fields.msg_off + crate::state::ATTESTATION_LEN]);
    Ok(out)
}

/// Anchor instruction discriminator of `finalize_guarded_swap` — the first 8
/// bytes of sha256("global:finalize_guarded_swap"). Computed on-chain so the
/// anti-theft check can never drift from the actual program binary.
pub fn finalize_discriminator() -> [u8; 8] {
    let digest = hash("global:finalize_guarded_swap".as_bytes());
    let mut out = [0u8; 8];
    out.copy_from_slice(&digest.as_ref()[0..8]);
    out
}

/// Ensures `finalize_guarded_swap` for THIS vault exists after the current
/// instruction in this exact transaction. Without this the begin/finalize
/// atomicity fails and an executor could move vault funds into the escrow and
/// never settle the swap leg (spec §2 — the anti-theft check).
pub fn assert_finalize_ix_present(
    instructions_sysvar: &AccountInfo,
    program_id: &Pubkey,
    vault_key: &Pubkey,
) -> Result<()> {
    let current_idx = load_current_index_checked(instructions_sysvar)? as usize;
    let finalize_disc = finalize_discriminator();
    let mut scan_idx = current_idx + 1;
    loop {
        match load_instruction_at_checked(scan_idx, instructions_sysvar) {
            Ok(ix) => {
                if ix.program_id == *program_id
                    && ix.data.len() >= 8
                    && ix.data[0..8] == finalize_disc
                    && ix.accounts.iter().any(|a| a.pubkey == *vault_key)
                {
                    return Ok(());
                }
                scan_idx += 1;
            }
            // Ran past the end of the transaction — finalize is missing.
            Err(_) => return err!(crate::errors::AegisError::MissingFinalizeIx),
        }
    }
}

/// Parses the 94-byte RiskAttestation from raw little-endian bytes (spec §4B):
/// vault_pubkey(32) | token_mint(32) | quote_price_usd_e6(8 u64) |
/// pool_liquidity_usd_e6(8 u64) | top10_bps(2 u16) | risk_flags(1 u8) |
/// expires_at_ts(8 i64) | reserved(3)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RiskAttestation {
    pub vault: Pubkey,
    pub token_mint: Pubkey,
    pub quote_price_usd_e6: u64,
    pub pool_liquidity_usd_e6: u64,
    pub top10_bps: u16,
    pub risk_flags: u8,
    pub expires_at_ts: i64,
}

pub fn parse_risk_attestation(bytes: &[u8; crate::state::ATTESTATION_LEN]) -> Result<RiskAttestation> {
    let vault_arr: [u8; 32] = bytes[0..32]
        .try_into()
        .map_err(|_| error!(crate::errors::AegisError::InvalidAttestationLength))?;
    let mint_arr: [u8; 32] = bytes[32..64]
        .try_into()
        .map_err(|_| error!(crate::errors::AegisError::InvalidAttestationLength))?;
    let vault = Pubkey::from(vault_arr);
    let token_mint = Pubkey::from(mint_arr);
    let quote_price_usd_e6 = u64::from_le_bytes(
        bytes[64..72].try_into().map_err(|_| error!(crate::errors::AegisError::InvalidAttestationLength))?,
    );
    let pool_liquidity_usd_e6 = u64::from_le_bytes(
        bytes[72..80].try_into().map_err(|_| error!(crate::errors::AegisError::InvalidAttestationLength))?,
    );
    let top10_bps = u16::from_le_bytes(
        bytes[80..82].try_into().map_err(|_| error!(crate::errors::AegisError::InvalidAttestationLength))?,
    );
    let risk_flags = bytes[82];
    let expires_at_ts = i64::from_le_bytes(
        bytes[83..91].try_into().map_err(|_| error!(crate::errors::AegisError::InvalidAttestationLength))?,
    );
    // bytes[91..94]: reserved

    Ok(RiskAttestation {
        vault,
        token_mint,
        quote_price_usd_e6,
        pool_liquidity_usd_e6,
        top10_bps,
        risk_flags,
        expires_at_ts,
    })
}
