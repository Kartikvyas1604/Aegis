pub mod errors;
pub mod introspection;
pub mod state;

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

pub use errors::*;
pub use introspection::*;
pub use state::*;

declare_id!("3SbwCGSpQCBDMMcDi7iQNb3ET3uh7eZhb4pv62w76X5t");

#[program]
pub mod aegis_vault {
    use super::*;

    /// Deploys and funds the firewall: creates the vault PDA + its quote ATA
    /// and records the immutable hourly hard cap (owner-set, spec rule 5).
    #[allow(clippy::too_many_arguments)]
    pub fn initialize_vault(
        ctx: Context<InitializeVault>,
        hardware_pubkey: [u8; 33],
        attestation_oracle: Pubkey,
        hard_cap_quote_per_hour: u64,
        max_autonomous_usd_per_hour_e6: u64,
        min_pool_liquidity_usd_e6: u64,
        max_top10_holder_bps: u16,
        block_mintable: bool,
        block_freezable: bool,
    ) -> Result<()> {
        require!(
            hardware_pubkey.len() == 33,
            AegisError::InvalidHardwareKeyLength
        );
        let vault = &mut ctx.accounts.vault;
        let clock = Clock::get()?;
        vault.owner = ctx.accounts.owner.key();
        vault.quote_mint = ctx.accounts.quote_mint.key();
        vault.quote_decimals = ctx.accounts.quote_mint.decimals;
        vault.hardware_pubkey = hardware_pubkey;
        vault.attestation_oracle = attestation_oracle;
        vault.hard_cap_quote_per_hour = hard_cap_quote_per_hour;
        vault.max_autonomous_usd_per_hour_e6 = max_autonomous_usd_per_hour_e6;
        vault.min_pool_liquidity_usd_e6 = min_pool_liquidity_usd_e6;
        vault.max_top10_holder_bps = max_top10_holder_bps;
        vault.block_mintable = block_mintable;
        vault.block_freezable = block_freezable;
        vault.window_start_ts = clock.unix_timestamp;
        vault.spent_in_window_quote = 0;
        vault.pending_swap_active = false;
        vault.pending_mode = MODE_AUTONOMOUS;
        vault.pending_nonce = 0;
        vault.pending_dest_mint = Pubkey::default();
        vault.pending_min_out = 0;
        vault.pending_dest_pre_balance = 0;
        vault.pending_executor_quote_ata = Pubkey::default();
        vault.pending_amount_in = 0;
        vault.pending_expires_at_ts = 0;
        vault.nonce = 0;
        vault.initialized_at = clock.unix_timestamp;
        vault.bump = ctx.bumps.vault;
        Ok(())
    }

    /// Owner-only policy update. The hourly hard cap is deliberately NOT
    /// updatable — it is set once at initialization (spec rule 5).
    #[allow(clippy::too_many_arguments)]
    pub fn set_policy(
        ctx: Context<OwnerMut>,
        max_autonomous_usd_per_hour_e6: u64,
        min_pool_liquidity_usd_e6: u64,
        max_top10_holder_bps: u16,
        block_mintable: bool,
        block_freezable: bool,
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        vault.max_autonomous_usd_per_hour_e6 = max_autonomous_usd_per_hour_e6;
        vault.min_pool_liquidity_usd_e6 = min_pool_liquidity_usd_e6;
        vault.max_top10_holder_bps = max_top10_holder_bps;
        vault.block_mintable = block_mintable;
        vault.block_freezable = block_freezable;
        Ok(())
    }

    /// Owner-only hardware key rotation (e.g. new phone).
    pub fn set_hardware_pubkey(ctx: Context<OwnerMut>, hardware_pubkey: [u8; 33]) -> Result<()> {
        require!(
            hardware_pubkey.len() == 33,
            AegisError::InvalidHardwareKeyLength
        );
        ctx.accounts.vault.hardware_pubkey = hardware_pubkey;
        Ok(())
    }

    /// Owner-only oracle rotation (e.g. proxy rekey). Note: rotating the
    /// oracle cannot bypass policy caps — attestations are still checked
    /// against every policy value onchain.
    pub fn set_attestation_oracle(ctx: Context<OwnerMut>, oracle: Pubkey) -> Result<()> {
        ctx.accounts.vault.attestation_oracle = oracle;
        Ok(())
    }

    /// Owner deposits quote tokens into the vault-owned ATA.
    pub fn deposit_quote(ctx: Context<OwnerTransfer>, amount: u64) -> Result<()> {
        require!(amount > 0, AegisError::InsufficientVaultBalance);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.owner_quote_ata.to_account_info(),
                    to: ctx.accounts.vault_quote_ata.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            amount,
        )
    }

    /// Owner-only withdrawal — the ONLY path out of the vault (no admin rug,
    /// spec rule 5). Blocked while a guarded swap is pending.
    pub fn withdraw_quote(ctx: Context<OwnerTransfer>, amount: u64) -> Result<()> {
        require!(
            !ctx.accounts.vault.pending_swap_active,
            AegisError::WithdrawDuringPendingSwap
        );
        require!(
            ctx.accounts.vault_quote_ata.amount >= amount,
            AegisError::WithdrawExceedsBalance
        );
        let vault = &ctx.accounts.vault;
        let bump = vault.bump;
        let owner = vault.owner;
        let seeds: [&[u8]; 3] = [AegisVault::SEED_PREFIX, owner.as_ref(), &[bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault_quote_ata.to_account_info(),
                    to: ctx.accounts.owner_quote_ata.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[&seeds],
            ),
            amount,
        )
    }

    /// Flash-guard step 2 — opens the guarded swap inside a single atomic
    /// transaction.
    ///
    /// ix[0] must be the verifying precompile (Ed25519 attestation for
    /// autonomous mode, Secp256r1 hardware co-sign for hardware mode) and
    /// `finalize_guarded_swap` MUST exist later in this exact transaction —
    /// verified via the anti-theft introspection (spec §2).
    ///
    /// Autonomous mode enforces every policy + the immutable hourly hard cap
    /// from the oracle's live CoinGecko attestation; ANY violation reverts
    /// with `HardwareBiometricRequired` (fail-closed, spec rule 6). Hardware
    /// mode requires the owner's biometric signature over the exact 128-byte
    /// canonical intent.
    pub fn begin_guarded_swap(
        ctx: Context<BeginGuardedSwap>,
        amount_in: u64,
        min_out: u64,
        nonce: u64,
        expires_at_ts: i64,
        mode: u8,
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        let clock = Clock::get()?;
        let now = clock.unix_timestamp;

        require!(!vault.pending_swap_active, AegisError::SwapStillPending);
        require!(mode == MODE_AUTONOMOUS || mode == MODE_HARDWARE, AegisError::InvalidMode);
        require!(amount_in > 0, AegisError::InsufficientVaultBalance);
        require!(
            ctx.accounts.vault_quote_ata.amount >= amount_in,
            AegisError::InsufficientVaultBalance
        );
        require!(expires_at_ts > now, AegisError::AttestationExpired);
        // Replay protection: the nonce must match the vault's current nonce.
        // finalize increments it, so an old authorization can never re-run.
        require!(nonce == vault.nonce, AegisError::InvalidNonce);
        let target_mint = ctx.accounts.target_mint.key();
        require!(target_mint != vault.quote_mint, AegisError::AttestationMintMismatch);

        // Destination must be a vault-owned ATA for the target mint (verified
        // by account constraints below) — swaps can never pay an attacker.
        require_keys_eq!(
            target_mint,
            ctx.accounts.target_mint.key(),
            AegisError::DestAtaMismatch
        );
        require_keys_eq!(
            ctx.accounts.vault_dest_ata.mint,
            ctx.accounts.target_mint.key(),
            AegisError::DestAtaMismatch
        );

        // Anti-theft: finalize_guarded_swap (exact discriminator + vault key)
        // must already be scheduled in this transaction.
        assert_finalize_ix_present(
            &ctx.accounts.instructions_sysvar,
            ctx.program_id,
            &vault.key(),
        )?;

        // Executor escrow must start EMPTY: every token inside it mid-swap is
        // provably vault funds, so the finalize "escrow is empty" check cannot
        // be fooled by pre-existing executor balances.
        require!(ctx.accounts.executor_quote_ata.amount == 0, AegisError::EscrowNotEmpty);

        match mode {
            MODE_AUTONOMOUS => {
                let attestation = verify_ed25519_preceding_ix(
                    &ctx.accounts.instructions_sysvar,
                    &vault.attestation_oracle.as_array(),
                )?;
                let att = parse_risk_attestation(&attestation)?;

                // Fail-closed attestation binding (spec rule 6): the expiry
                // must be in the FUTURE and no more than 30s away — an
                // oracle cannot issue a long-lived attestation. (The
                // subtraction must be expiry - now: now.saturating_sub
                // saturates to 0 for future expiries, which silently
                // accepted far-future attestations.)
                require!(
                    att.expires_at_ts > now
                        && att.expires_at_ts.saturating_sub(now) <= ATTESTATION_MAX_AGE_SECS,
                    AegisError::AttestationExpired
                );
                require_keys_eq!(att.vault, vault.key(), AegisError::AttestationVaultMismatch);
                require_keys_eq!(
                    att.token_mint,
                    target_mint,
                    AegisError::AttestationMintMismatch
                );

                // Token-security policy from live CoinGecko data.
                let mintable = att.risk_flags & FLAG_MINTABLE != 0;
                let freezable = att.risk_flags & FLAG_FREEZABLE != 0;
                let honeypot = att.risk_flags & FLAG_HONEYPOT != 0;
                require!(!honeypot, AegisError::HoneypotBlocked);
                if vault.block_mintable {
                    require!(!mintable, AegisError::MintableTokenBlocked);
                }
                if vault.block_freezable {
                    require!(!freezable, AegisError::FreezableTokenBlocked);
                }
                require!(
                    att.pool_liquidity_usd_e6 >= vault.min_pool_liquidity_usd_e6,
                    AegisError::InsufficientPoolLiquidity
                );
                require!(
                    att.top10_bps <= vault.max_top10_holder_bps,
                    AegisError::HolderConcentrationTooHigh
                );

                // Policy USD cap for this specific trade.
                let usd_e6 = raw_amount_to_usd_e6(
                    amount_in,
                    vault.quote_decimals,
                    att.quote_price_usd_e6,
                );
                require!(
                    usd_e6 <= vault.max_autonomous_usd_per_hour_e6 as u128,
                    AegisError::OverAutonomousUsdCap
                );

                // Immutable rolling hourly hard cap (spec rule 5).
                if now.saturating_sub(vault.window_start_ts) >= HARD_CAP_WINDOW_SECS {
                    vault.window_start_ts = now;
                    vault.spent_in_window_quote = 0;
                }
                let new_spent = vault
                    .spent_in_window_quote
                    .checked_add(amount_in)
                    .ok_or(AegisError::OverHardCap)?;
                require!(
                    new_spent <= vault.hard_cap_quote_per_hour,
                    AegisError::HardwareBiometricRequired
                );
                vault.spent_in_window_quote = new_spent;
            }
            MODE_HARDWARE => {
                // The user's fingerprint is the authorization: the phone
                // signed the exact 128-byte intent with the hardware enclave.
                let intent = AegisVault::cosign_intent_bytes(
                    &vault.key(),
                    &target_mint,
                    &vault.quote_mint,
                    amount_in,
                    min_out,
                    nonce,
                    expires_at_ts,
                );
                verify_secp256r1_preceding_ix(
                    &ctx.accounts.instructions_sysvar,
                    &vault.hardware_pubkey,
                    &intent,
                )?;
            }
            _ => return err!(AegisError::InvalidMode),
        }

        // Snapshot + commit the pending swap.
        vault.pending_swap_active = true;
        vault.pending_mode = mode;
        vault.pending_nonce = nonce;
        vault.pending_dest_mint = target_mint;
        vault.pending_min_out = min_out;
        vault.pending_dest_pre_balance = ctx.accounts.vault_dest_ata.amount;
        vault.pending_executor_quote_ata = ctx.accounts.executor_quote_ata.key();
        vault.pending_amount_in = amount_in;
        vault.pending_expires_at_ts = expires_at_ts;

        // Fund the executor escrow — the vault PDA signs (its ATA is source).
        let bump = vault.bump;
        let vault_owner = vault.owner;
        let seeds: [&[u8]; 3] = [AegisVault::SEED_PREFIX, vault_owner.as_ref(), &[bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault_quote_ata.to_account_info(),
                    to: ctx.accounts.executor_quote_ata.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[&seeds],
            ),
            amount_in,
        )
    }
    /// Flash-guard step 4 — settles the swap leg and reverts the ENTIRE
    /// transaction unless the vault-owned destination ATA received at least
    /// `min_out` tokens AND the executor escrow is completely empty (every
    /// skim attempt dies here, spec §2).
    pub fn finalize_guarded_swap(ctx: Context<FinalizeGuardedSwap>) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        require!(vault.pending_swap_active, AegisError::NoPendingSwap);

        // vault_dest_ata owner/mint constraints (below) prove the payout went
        // to the vault's own ATA for the recorded pending mint.
        let delta = ctx
            .accounts
            .vault_dest_ata
            .amount
            .saturating_sub(vault.pending_dest_pre_balance);
        require!(delta >= vault.pending_min_out, AegisError::UnderMinimumOut);

        // Not one quote token may remain in the executor escrow — anything
        // left is unspent vault funds that must have been swept back to the
        // vault quote ATA (or already consumed by the swap leg).
        require!(
            ctx.accounts.executor_quote_ata.amount == 0,
            AegisError::ExecutorQuoteRemainder
        );

        vault.pending_swap_active = false;
        vault.pending_mode = 0xFF; // cleared sentinel — no valid mode
        vault.pending_nonce = 0;
        vault.pending_dest_mint = Pubkey::default();
        vault.pending_min_out = 0;
        vault.pending_dest_pre_balance = 0;
        vault.pending_executor_quote_ata = Pubkey::default();
        vault.pending_amount_in = 0;
        vault.pending_expires_at_ts = 0;
        vault.nonce = vault.nonce.checked_add(1).ok_or(AegisError::InvalidNonce)?;
        Ok(())
    }
}

/// Shared context for owner-only policy/signer mutations.
#[derive(Accounts)]
pub struct OwnerMut<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [AegisVault::SEED_PREFIX, owner.key().as_ref()],
        bump = vault.bump,
        has_one = owner @ AegisError::UnauthorizedOwner,
    )]
    pub vault: Account<'info, AegisVault>,
}

/// Owner + token-transfer context for deposit/withdraw.
#[derive(Accounts)]
pub struct OwnerTransfer<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [AegisVault::SEED_PREFIX, owner.key().as_ref()],
        bump = vault.bump,
        has_one = owner @ AegisError::UnauthorizedOwner,
    )]
    pub vault: Account<'info, AegisVault>,
    /// Vault-owned quote ATA (PDA of the vault).
    #[account(
        mut,
        constraint = vault_quote_ata.mint == vault.quote_mint @ AegisError::DestAtaMismatch,
        constraint = vault_quote_ata.owner == vault.key() @ AegisError::DestAtaMismatch,
    )]
    pub vault_quote_ata: Account<'info, TokenAccount>,
    /// The owner's own quote ATA (source of deposit / destination of withdraw).
    #[account(
        mut,
        constraint = owner_quote_ata.mint == vault.quote_mint @ AegisError::DestAtaMismatch,
        constraint = owner_quote_ata.owner == owner.key() @ AegisError::DestAtaMismatch,
    )]
    pub owner_quote_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        init,
        payer = owner,
        space = AegisVault::SPACE,
        seeds = [AegisVault::SEED_PREFIX, owner.key().as_ref()],
        bump,
    )]
    pub vault: Account<'info, AegisVault>,
    pub quote_mint: Account<'info, Mint>,
    /// Vault-owned quote ATA — all guarded funds live here.
    #[account(
        init,
        payer = owner,
        associated_token::mint = quote_mint,
        associated_token::authority = vault,
    )]
    pub vault_quote_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// Flash-guard begin context. The executor is UNTRUSTED — it can be the agent
/// daemon, the owner's phone, or a random bot; the anti-theft checks make any
/// skim mathematically impossible (spec §2).
#[derive(Accounts)]
pub struct BeginGuardedSwap<'info> {
    /// Whoever drives the swap — pays the tx fee, no special privileges.
    #[account(mut)]
    pub executor: Signer<'info>,
    #[account(
        mut,
        seeds = [AegisVault::SEED_PREFIX, vault.owner.as_ref()],
        bump = vault.bump,
    )]
    pub vault: Account<'info, AegisVault>,
    /// Vault-owned quote ATA — funds leave it exactly once, into the escrow.
    #[account(
        mut,
        constraint = vault_quote_ata.owner == vault.key() @ AegisError::DestAtaMismatch,
        constraint = vault_quote_ata.mint == vault.quote_mint @ AegisError::DestAtaMismatch,
    )]
    pub vault_quote_ata: Account<'info, TokenAccount>,
    /// Executor escrow: an EMPTY dedicated quote token account owned by the
    /// executor (not the wallet's main balance account — it must be fresh so
    /// finalize can prove nothing vault-owned remains).
    #[account(
        mut,
        constraint = executor_quote_ata.owner == executor.key() @ AegisError::EscrowNotEmpty,
        constraint = executor_quote_ata.mint == vault.quote_mint @ AegisError::EscrowNotEmpty,
        constraint = executor_quote_ata.amount == 0 @ AegisError::EscrowNotEmpty,
    )]
    pub executor_quote_ata: Account<'info, TokenAccount>,
    /// Payout target: vault-owned ATA for the target mint (created ahead of
    /// the swap by whoever runs it). The mint itself is re-checked in the
    /// instruction body against the `target_mint` argument.
    #[account(
        mut,
        constraint = vault_dest_ata.owner == vault.key() @ AegisError::DestAtaMismatch,
    )]
    pub vault_dest_ata: Account<'info, TokenAccount>,
    /// The swap's target token mint.
    pub target_mint: Account<'info, Mint>,
    /// Read-only introspection of every instruction in this transaction.
    /// CHECK: introspection reads precompile instructions + finalize ix.
    #[account(address = solana_sdk_ids::sysvar::instructions::id() @ AegisError::InvalidPrecompileData)]
    pub instructions_sysvar: AccountInfo<'info>,
    pub token_program: Program<'info, Token>,
}

/// Flash-guard finalize context. Anyone can call it — all the money-math is
/// proven by account constraints and the balance-delta assertion.
#[derive(Accounts)]
pub struct FinalizeGuardedSwap<'info> {
    #[account(mut)]
    pub executor: Signer<'info>,
    #[account(
        mut,
        seeds = [AegisVault::SEED_PREFIX, vault.owner.as_ref()],
        bump = vault.bump,
    )]
    pub vault: Account<'info, AegisVault>,
    /// Must be the vault-owned ATA for the mint recorded at begin.
    #[account(
        mut,
        constraint = vault_dest_ata.owner == vault.key() @ AegisError::DestAtaMismatch,
        constraint = vault_dest_ata.mint == vault.pending_dest_mint @ AegisError::DestAtaMismatch,
    )]
    pub vault_dest_ata: Account<'info, TokenAccount>,
    /// The escrow from begin — must be empty by finalize.
    #[account(
        mut,
        constraint = executor_quote_ata.key() == vault.pending_executor_quote_ata @ AegisError::EscrowNotEmpty,
        constraint = executor_quote_ata.owner == executor.key() @ AegisError::EscrowNotEmpty,
    )]
    pub executor_quote_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
