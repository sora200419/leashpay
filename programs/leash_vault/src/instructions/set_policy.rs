use anchor_lang::prelude::*;

use crate::{constants::*, state::Vault};

#[derive(Accounts)]
pub struct SetPolicy<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [VAULT_SEED, owner.key().as_ref()],
        bump = vault.bump,
        has_one = owner
    )]
    pub vault: Account<'info, Vault>,
}

/// Replace the agent and policy. Does not reset `spent_today`, so lowering the daily
/// limit takes effect immediately for the current window.
pub fn handle_set_policy(
    ctx: Context<SetPolicy>,
    agent: Pubkey,
    per_tx_limit: u64,
    daily_limit: u64,
    allowed_payees: Vec<Pubkey>,
) -> Result<()> {
    Vault::validate_policy(per_tx_limit, daily_limit, &allowed_payees)?;

    let vault = &mut ctx.accounts.vault;
    vault.agent = agent;
    vault.per_tx_limit = per_tx_limit;
    vault.daily_limit = daily_limit;
    vault.allowed_payees = allowed_payees;
    Ok(())
}
