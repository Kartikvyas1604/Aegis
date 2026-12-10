use anchor_lang::prelude::*;

/// Explicit AegisError codes — every failure mode is a named error surfaced to
/// the client with human-readable copy (spec §1 errors.rs, §5B1 error decoding).
#[error_code]
pub enum AegisError {
    #[msg("Vault is already initialized for this owner")]
    AlreadyInitialized = 0x1770,
    #[msg("Vault account has not been initialized")]
    NotInitialized = 0x1771,
    #[msg("Only the vault owner may perform this action")]
    UnauthorizedOwner = 0x1772,
    #[msg("Hardware public key must be exactly 33 bytes (compressed P-256 point)")]
    InvalidHardwareKeyLength = 0x1773,
    #[msg("Secp256r1SigVerify precompile signature does not match the vault hardware key")]
    HardwareKeyMismatch = 0x1774,
    #[msg("Secp256r1SigVerify message bytes do not match the canonical co-sign intent")]
    IntentMismatch = 0x1775,
    #[msg("Ed25519 precompile signature is not from the registered attestation oracle")]
    OracleKeyMismatch = 0x1776,
    #[msg("RiskAttestation has expired (older than the 30s fail-closed window)")]
    AttestationExpired = 0x1777,
    #[msg("RiskAttestation must be exactly 94 bytes")]
    InvalidAttestationLength = 0x1778,
    #[msg("RiskAttestation vault field does not match this vault PDA")]
    AttestationVaultMismatch = 0x1779,
    #[msg("RiskAttestation token mint does not match the swap target")]
    AttestationMintMismatch = 0x177a,
    #[msg("Autonomous trade blocked onchain — live hardware biometric co-sign required")]
    HardwareBiometricRequired = 0x1780,
    #[msg("Autonomous trade exceeds the policy max-autonomous-USD-per-hour cap")]
    OverAutonomousUsdCap = 0x1781,
    #[msg("Autonomous trade exceeds the immutable hard_cap_quote_per_hour")]
    OverHardCap = 0x1782,
    #[msg("Token pool liquidity is below the policy minimum")]
    InsufficientPoolLiquidity = 0x1783,
    #[msg("Top-10 holder concentration exceeds the policy maximum")]
    HolderConcentrationTooHigh = 0x1784,
    #[msg("Token mint authority is active and policy blocks mintable tokens")]
    MintableTokenBlocked = 0x1785,
    #[msg("Token freeze authority is active and policy blocks freezable tokens")]
    FreezableTokenBlocked = 0x1786,
    #[msg("CoinGecko honeypot flag set — token is not sellable")]
    HoneypotBlocked = 0x1787,
    #[msg("Nonce replay detected — replaying the same swap nonce is forbidden")]
    InvalidNonce = 0x1788,
    #[msg("finalize_guarded_swap must be present later in this exact transaction")]
    MissingFinalizeIx = 0x1789,
    #[msg("No precompile verification instruction found immediately before this instruction")]
    MissingPrecompileIx = 0x1790,
    #[msg("The preceding instruction is not a Secp256r1/Ed25519 signature-verify precompile")]
    InvalidPrecompileProgram = 0x1791,
    #[msg("Precompile instruction data is malformed (offsets, indices or bounds)")]
    InvalidPrecompileData = 0x1792,
    #[msg("Swap produced fewer destination tokens than the guaranteed minimum out")]
    UnderMinimumOut = 0x1793,
    #[msg("A guarded swap is already pending on this vault")]
    SwapStillPending = 0x1794,
    #[msg("No guarded swap is pending on this vault")]
    NoPendingSwap = 0x1795,
    #[msg("The destination token account is not a vault-owned ATA for the target mint")]
    DestAtaMismatch = 0x1796,
    #[msg("Executor escrow token account is not empty — vault funds could be skimmed")]
    EscrowNotEmpty = 0x1797,
    #[msg("Executor escrow still holds quote tokens after the swap — remainder not swept")]
    ExecutorQuoteRemainder = 0x1798,
    #[msg("Withdrawal exceeds the vault quote balance")]
    WithdrawExceedsBalance = 0x1799,
    #[msg("Unknown swap mode (0 = autonomous attestation, 1 = hardware biometric)")]
    InvalidMode = 0x1800,
    #[msg("Requested quote amount exceeds the vault balance")]
    InsufficientVaultBalance = 0x1801,
    #[msg("Withdrawals are blocked while a guarded swap is pending")]
    WithdrawDuringPendingSwap = 0x1802,
}
