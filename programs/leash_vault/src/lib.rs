pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg");

/// LeashPay vault: an owner funds a vault and an AI agent may spend from it only
/// within the per-transaction cap, daily cap and payee allowlist enforced here.
#[program]
pub mod leash_vault {
    use super::*;

    pub fn initialize_vault(
        ctx: Context<InitializeVault>,
        agent: Pubkey,
        per_tx_limit: u64,
        daily_limit: u64,
        allowed_payees: Vec<Pubkey>,
    ) -> Result<()> {
        crate::instructions::initialize_vault::handle_initialize_vault(
            ctx,
            agent,
            per_tx_limit,
            daily_limit,
            allowed_payees,
        )
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        crate::instructions::deposit::handle_deposit(ctx, amount)
    }

    pub fn set_policy(
        ctx: Context<SetPolicy>,
        agent: Pubkey,
        per_tx_limit: u64,
        daily_limit: u64,
        allowed_payees: Vec<Pubkey>,
    ) -> Result<()> {
        crate::instructions::set_policy::handle_set_policy(
            ctx,
            agent,
            per_tx_limit,
            daily_limit,
            allowed_payees,
        )
    }

    pub fn set_paused(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
        crate::instructions::set_paused::handle_set_paused(ctx, paused)
    }

    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        crate::instructions::withdraw::handle_withdraw(ctx, amount)
    }

    pub fn agent_pay(ctx: Context<AgentPay>, amount: u64, memo_hash: [u8; 32]) -> Result<()> {
        crate::instructions::agent_pay::handle_agent_pay(ctx, amount, memo_hash)
    }
}
