use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{
    constants::*,
    error::ErrorCode,
    state::{PaymentMade, Receipt, Vault},
};

#[derive(Accounts)]
#[instruction(amount: u64, memo_hash: [u8; 32])]
pub struct AgentPay<'info> {
    /// The vault's registered agent. Also pays rent for the receipt.
    #[account(mut)]
    pub agent: Signer<'info>,
    #[account(
        mut,
        seeds = [VAULT_SEED, vault.owner.as_ref()],
        bump = vault.bump,
        has_one = agent,
        has_one = mint
    )]
    pub vault: Account<'info, Vault>,
    pub mint: Account<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = vault,
        associated_token::token_program = token_program
    )]
    pub vault_token: Account<'info, TokenAccount>,
    /// Destination token account. Its owner (wallet) must be on the allowlist.
    #[account(mut, token::mint = mint)]
    pub payee_token: Account<'info, TokenAccount>,
    /// One receipt per (vault, memo_hash): paying the same memo twice fails here.
    #[account(
        init,
        payer = agent,
        space = 8 + Receipt::INIT_SPACE,
        seeds = [RECEIPT_SEED, vault.key().as_ref(), memo_hash.as_ref()],
        bump
    )]
    pub receipt: Account<'info, Receipt>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_agent_pay(ctx: Context<AgentPay>, amount: u64, memo_hash: [u8; 32]) -> Result<()> {
    let payee = ctx.accounts.payee_token.owner;
    let now = Clock::get()?.unix_timestamp;

    // Checks and state update first, then the transfer.
    let vault = &mut ctx.accounts.vault;
    require!(!vault.paused, ErrorCode::VaultPaused);
    require!(amount > 0, ErrorCode::ZeroAmount);
    require!(
        vault.allowed_payees.contains(&payee),
        ErrorCode::PayeeNotAllowed
    );
    require!(amount <= vault.per_tx_limit, ErrorCode::ExceedsPerTxLimit);
    vault.roll_day(now)?;
    let spent_after = vault
        .spent_today
        .checked_add(amount)
        .ok_or(ErrorCode::MathOverflow)?;
    require!(
        spent_after <= vault.daily_limit,
        ErrorCode::ExceedsDailyLimit
    );
    vault.spent_today = spent_after;

    let owner_key = vault.owner;
    let vault_key = vault.key();
    let agent_key = vault.agent;
    let bump = [vault.bump];
    let signer_seeds: &[&[&[u8]]] = &[&[VAULT_SEED, owner_key.as_ref(), &bump]];

    let accounts = TransferChecked {
        from: ctx.accounts.vault_token.to_account_info(),
        mint: ctx.accounts.mint.to_account_info(),
        to: ctx.accounts.payee_token.to_account_info(),
        authority: ctx.accounts.vault.to_account_info(),
    };
    token::transfer_checked(
        CpiContext::new_with_signer(ctx.accounts.token_program.key(), accounts, signer_seeds),
        amount,
        ctx.accounts.mint.decimals,
    )?;

    ctx.accounts.receipt.set_inner(Receipt {
        vault: vault_key,
        payee,
        amount,
        memo_hash,
        paid_at: now,
        bump: ctx.bumps.receipt,
    });

    emit!(PaymentMade {
        vault: vault_key,
        agent: agent_key,
        payee,
        amount,
        memo_hash,
        spent_today: spent_after,
        paid_at: now,
    });
    Ok(())
}
