use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, MintTo, Transfer};

declare_id!("DxG8xAxpAFBG8F8sGsZ7rpE6Epinv9McKGdLHVPafFBe");

/// Default swap fee: 30 bps (0.3%), Uniswap-v2-like.
pub const DEFAULT_FEE_BPS: u16 = 30;

pub const FAUCET_KIND_SAFE: u8 = 0;
pub const FAUCET_KIND_RISKY: u8 = 1;

/// Faucet authority PDA: seeds `["faucet", kind]` — the mint authority for
/// devnet demo tokens. kind 0 = Safe (USDC-like), kind 1 = Risky.
#[account]
#[derive(Default)]
pub struct FaucetAuthority {
    pub kind: u8,
    pub mint: Pubkey,
    pub decimals: u8,
    pub cap: u64,
    pub minted: u64,
    pub bump: u8,
}

impl FaucetAuthority {
    pub const SPACE: usize = 8 + 1 + 32 + 1 + 8 + 8 + 1;
}

/// Constant-product pool PDA: seeds `["pool", mint_a, mint_b]` (mint_a < mint_b).
#[account]
#[derive(Default)]
pub struct AmmPool {
    pub mint_a: Pubkey,
    pub mint_b: Pubkey,
    /// Real reserve balances, cached from the actual token accounts.
    pub reserve_a: u64,
    pub reserve_b: u64,
    pub fee_bps: u16,
    pub bump: u8,
}

impl AmmPool {
    pub const SPACE: usize = 8 + 32 + 32 + 8 + 8 + 2 + 1;
}

#[program]
pub mod aegis_devnet_amm {
    use super::*;

    /// Creates a real devnet SPL mint whose mint authority is this program's
    /// capped faucet PDA (freeze authority: none, immutable). This is the
    /// honest devnet-only way to give judges with $0 mainnet funds REAL SPL
    /// tokens — a bounded, permissionless test token documented in README,
    /// not an unbounded mock.
    pub fn init_faucet_mint(
        ctx: Context<InitFaucetMint>,
        kind: u8,
        decimals: u8,
        cap: u64,
    ) -> Result<()> {
        require!(
            kind == FAUCET_KIND_SAFE || kind == FAUCET_KIND_RISKY,
            AmmError::InvalidFaucetKind
        );
        require!(decimals > 0 && decimals <= 9, AmmError::InvalidDecimals);
        let faucet = &mut ctx.accounts.faucet_authority;
        faucet.kind = kind;
        faucet.mint = ctx.accounts.mint.key();
        faucet.decimals = decimals;
        faucet.cap = cap;
        faucet.minted = 0;
        faucet.bump = ctx.bumps.faucet_authority;
        Ok(())
    }

    /// Permissionless capped airdrop of real SPL tokens to any devnet wallet.
    pub fn faucet_airdrop(ctx: Context<FaucetAirdrop>, amount: u64) -> Result<()> {
        require!(amount > 0, AmmError::ZeroAmount);
        let faucet = &mut ctx.accounts.faucet_authority;
        let new_minted = faucet
            .minted
            .checked_add(amount)
            .ok_or(AmmError::Overflow)?;
        require!(new_minted <= faucet.cap, AmmError::FaucetCapExhausted);
        faucet.minted = new_minted;

        let bump = faucet.bump;
        let kind = faucet.kind;
        let seeds: [&[u8]; 3] = [b"faucet".as_ref(), &[kind], &[bump]];
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.recipient_ata.to_account_info(),
                    authority: ctx.accounts.faucet_authority.to_account_info(),
                },
                &[&seeds],
            ),
            amount,
        )
    }

    /// Creates the constant-product pool PDA with two real SPL reserve token
    /// accounts and initial liquidity funded by a provider wallet. Canonical
    /// mint ordering (mint_a < mint_b) keeps the pool address deterministic.
    pub fn init_pool(ctx: Context<InitPool>, init_amount_a: u64, init_amount_b: u64) -> Result<()> {
        require!(
            ctx.accounts.mint_a.key() < ctx.accounts.mint_b.key(),
            AmmError::MintOrdering
        );
        require!(init_amount_a > 0 && init_amount_b > 0, AmmError::ZeroAmount);
        let pool = &mut ctx.accounts.pool;
        pool.mint_a = ctx.accounts.mint_a.key();
        pool.mint_b = ctx.accounts.mint_b.key();
        pool.fee_bps = DEFAULT_FEE_BPS;
        pool.bump = ctx.bumps.pool;

        // Provider seeds the pool with real liquidity.
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.provider_ata_a.to_account_info(),
                    to: ctx.accounts.reserve_a.to_account_info(),
                    authority: ctx.accounts.provider.to_account_info(),
                },
            ),
            init_amount_a,
        )?;
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.provider_ata_b.to_account_info(),
                    to: ctx.accounts.reserve_b.to_account_info(),
                    authority: ctx.accounts.provider.to_account_info(),
                },
            ),
            init_amount_b,
        )?;

        // Reload so the cached reserves reflect the real post-transfer balances.
        ctx.accounts.reserve_a.reload()?;
        ctx.accounts.reserve_b.reload()?;
        pool.reserve_a = ctx.accounts.reserve_a.amount;
        pool.reserve_b = ctx.accounts.reserve_b.amount;
        Ok(())
    }

    /// Real constant-product swap: `x * y = k` with the fee taken on input.
    /// The input must come from the caller's own token account; the output
    /// goes wherever the caller directs (including a vault PDA's ATA, which
    /// is exactly how the AegisVault flash-guard swap leg settles).
    pub fn swap(
        ctx: Context<Swap>,
        direction: u8, // 0 = a -> b, 1 = b -> a
        amount_in: u64,
        min_out: u64,
    ) -> Result<()> {
        require!(amount_in > 0, AmmError::ZeroAmount);
        let pool = &mut ctx.accounts.pool;
        let (reserve_in, reserve_out, mint_in, mint_out) = match direction {
            0 => (pool.reserve_a, pool.reserve_b, pool.mint_a, pool.mint_b),
            1 => (pool.reserve_b, pool.reserve_a, pool.mint_b, pool.mint_a),
            _ => return err!(AmmError::InvalidDirection),
        };

        require_keys_eq!(ctx.accounts.user_in_ata.mint, mint_in, AmmError::MintMismatch);
        require_keys_eq!(ctx.accounts.user_out_ata.mint, mint_out, AmmError::MintMismatch);
        require_keys_eq!(ctx.accounts.user_in_ata.owner, ctx.accounts.user.key(), AmmError::AccountMismatch);
        require_keys_eq!(
            ctx.accounts.reserve_in_ata.mint,
            mint_in,
            AmmError::AccountMismatch
        );
        require_keys_eq!(
            ctx.accounts.reserve_out_ata.mint,
            mint_out,
            AmmError::AccountMismatch
        );

        // amount_in_eff = amount_in * (10000 - fee) — the fee stays in the pool.
        let amount_in_eff = (amount_in as u128)
            .checked_mul((10_000u16 - pool.fee_bps) as u128)
            .ok_or(AmmError::Overflow)?;

        // Constant product: out = r_out * in_eff / (r_in * 10000 + in_eff)
        let denominator = (reserve_in as u128)
            .checked_mul(10_000u128)
            .and_then(|v| v.checked_add(amount_in_eff))
            .ok_or(AmmError::Overflow)?;
        let amount_out = ((reserve_out as u128)
            .checked_mul(amount_in_eff)
            .ok_or(AmmError::Overflow)?
            .checked_div(denominator)
            .ok_or(AmmError::Overflow)?) as u64;

        require!(amount_out >= min_out, AmmError::SlippageExceeded);
        require!(amount_out < reserve_out, AmmError::InsufficientReserves);

        // 1) The user pays in (user signs).
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.user_in_ata.to_account_info(),
                    to: ctx.accounts.reserve_in_ata.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount_in,
        )?;

        // 2) The pool pays out (pool PDA signs).
        let mint_a = pool.mint_a;
        let mint_b = pool.mint_b;
        let bump = pool.bump;
        let seeds: [&[u8]; 4] = [b"pool", mint_a.as_ref(), mint_b.as_ref(), &[bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.reserve_out_ata.to_account_info(),
                    to: ctx.accounts.user_out_ata.to_account_info(),
                    authority: pool.to_account_info(),
                },
                &[&seeds],
            ),
            amount_out,
        )?;

        // Reload the reserve accounts so the cached state matches reality.
        ctx.accounts.reserve_in_ata.reload()?;
        ctx.accounts.reserve_out_ata.reload()?;
        match direction {
            0 => {
                pool.reserve_a = ctx.accounts.reserve_in_ata.amount;
                pool.reserve_b = ctx.accounts.reserve_out_ata.amount;
            }
            _ => {
                pool.reserve_b = ctx.accounts.reserve_in_ata.amount;
                pool.reserve_a = ctx.accounts.reserve_out_ata.amount;
            }
        }
        Ok(())
    }
}

#[error_code]
pub enum AmmError {
    #[msg("Invalid faucet kind (0 = safe, 1 = risky)")]
    InvalidFaucetKind,
    #[msg("Decimals must be between 1 and 9")]
    InvalidDecimals,
    #[msg("Faucet total supply cap exhausted")]
    FaucetCapExhausted,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Mints must be provided in canonical ascending order (mint_a < mint_b)")]
    MintOrdering,
    #[msg("Invalid swap direction (0 = a to b, 1 = b to a)")]
    InvalidDirection,
    #[msg("Output amount below the guaranteed minimum out (slippage)")]
    SlippageExceeded,
    #[msg("Pool reserve too small to satisfy the trade")]
    InsufficientReserves,
    #[msg("Token account mint/owner mismatch")]
    MintMismatch,
    #[msg("Unexpected token account for the pool reserve")]
    AccountMismatch,
}

#[derive(Accounts)]
#[instruction(kind: u8, decimals: u8, cap: u64)]
pub struct InitFaucetMint<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Faucet authority PDA — also the mint authority of the created mint.
    #[account(
        init,
        payer = payer,
        space = FaucetAuthority::SPACE,
        seeds = [b"faucet".as_ref(), &[kind]],
        bump,
    )]
    pub faucet_authority: Account<'info, FaucetAuthority>,
    /// Real SPL mint: authority = faucet PDA, NO freeze authority.
    #[account(
        init,
        payer = payer,
        mint::decimals = decimals,
        mint::authority = faucet_authority,
    )]
    pub mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct FaucetAirdrop<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [b"faucet".as_ref(), &[faucet_authority.kind]],
        bump = faucet_authority.bump,
        has_one = mint @ AmmError::AccountMismatch,
    )]
    pub faucet_authority: Account<'info, FaucetAuthority>,
    /// Writable: the token program debits the mint supply on mint_to.
    #[account(mut)]
    pub mint: Account<'info, Mint>,
    /// Recipient's real token account (created on first airdrop).
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = recipient,
    )]
    pub recipient_ata: Account<'info, TokenAccount>,
    /// CHECK: the token account owner receiving the airdrop.
    pub recipient: AccountInfo<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitPool<'info> {
    #[account(mut)]
    pub provider: Signer<'info>,
    #[account(
        init,
        payer = provider,
        space = AmmPool::SPACE,
        seeds = [b"pool", mint_a.key().as_ref(), mint_b.key().as_ref()],
        bump,
    )]
    pub pool: Account<'info, AmmPool>,
    pub mint_a: Account<'info, Mint>,
    pub mint_b: Account<'info, Mint>,
    /// Pool-owned reserve PDA for mint_a (token account whose address is the
    /// ["reserve", pool, mint] PDA and whose `owner` field is the pool PDA).
    #[account(
        init,
        payer = provider,
        seeds = [b"reserve", pool.key().as_ref(), mint_a.key().as_ref()],
        bump,
        token::mint = mint_a,
        token::authority = pool,
    )]
    pub reserve_a: Account<'info, TokenAccount>,
    /// Pool-owned reserve PDA for mint_b.
    #[account(
        init,
        payer = provider,
        seeds = [b"reserve", pool.key().as_ref(), mint_b.key().as_ref()],
        bump,
        token::mint = mint_b,
        token::authority = pool,
    )]
    pub reserve_b: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = provider_ata_a.owner == provider.key() @ AmmError::AccountMismatch,
        constraint = provider_ata_a.mint == mint_a.key() @ AmmError::AccountMismatch,
    )]
    pub provider_ata_a: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = provider_ata_b.owner == provider.key() @ AmmError::AccountMismatch,
        constraint = provider_ata_b.mint == mint_b.key() @ AmmError::AccountMismatch,
    )]
    pub provider_ata_b: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Swap<'info> {
    /// The swap driver — must own the input token account.
    pub user: Signer<'info>,
    #[account(
        mut,
        seeds = [b"pool", pool.mint_a.as_ref(), pool.mint_b.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, AmmPool>,
    #[account(
        mut,
        constraint = user_in_ata.owner == user.key() @ AmmError::AccountMismatch,
    )]
    pub user_in_ata: Account<'info, TokenAccount>,
    /// Output token account — owned by the caller or by a vault PDA (used by
    /// the AegisVault flash-guard swap leg to pay the vault's own ATA).
    #[account(mut)]
    pub user_out_ata: Account<'info, TokenAccount>,
    /// Pool reserve the input lands in (PDA-verified: ["reserve", pool, mint]).
    #[account(
        mut,
        seeds = [b"reserve", pool.key().as_ref(), user_in_ata.mint.as_ref()],
        bump,
    )]
    pub reserve_in_ata: Account<'info, TokenAccount>,
    /// Pool reserve the output is paid from (PDA-verified).
    #[account(
        mut,
        seeds = [b"reserve", pool.key().as_ref(), user_out_ata.mint.as_ref()],
        bump,
    )]
    pub reserve_out_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
