use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{constants::*, state::Vault};

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        init,
        payer = owner,
        space = 8 + Vault::INIT_SPACE,
        seeds = [VAULT_SEED, owner.key().as_ref()],
        bump
    )]
    pub vault: Account<'info, Vault>,
    pub mint: Account<'info, Mint>,
    /// `init_if_needed`: anyone can create this ATA (or send tokens to the vault address) before
    /// the owner initialises the vault, and a plain `init` would then fail forever. When it already
    /// exists, Anchor still checks its mint, owner (the vault PDA), token program and ATA address.
    #[account(
        init_if_needed,
        payer = owner,
        associated_token::mint = mint,
        associated_token::authority = vault,
        associated_token::token_program = token_program
    )]
    pub vault_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_vault(
    ctx: Context<InitializeVault>,
    agent: Pubkey,
    per_tx_limit: u64,
    daily_limit: u64,
    allowed_payees: Vec<Pubkey>,
) -> Result<()> {
    Vault::validate_policy(per_tx_limit, daily_limit, &allowed_payees)?;
    let now = Clock::get()?.unix_timestamp;

    ctx.accounts.vault.set_inner(Vault {
        owner: ctx.accounts.owner.key(),
        agent,
        mint: ctx.accounts.mint.key(),
        per_tx_limit,
        daily_limit,
        spent_today: 0,
        day_start: now,
        paused: false,
        allowed_payees,
        bump: ctx.bumps.vault,
    });
    Ok(())
}
