use anchor_lang::prelude::*;

use crate::{constants::*, error::ErrorCode};

/// One agent budget, owned by `owner`. PDA seeds: ["vault", owner].
#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub owner: Pubkey,
    /// The only key allowed to call `agent_pay`.
    pub agent: Pubkey,
    /// SPL mint the vault holds (devnet mock USDC). Never changes after creation.
    pub mint: Pubkey,
    /// Max amount per `agent_pay`, in mint minor units.
    pub per_tx_limit: u64,
    /// Max total `agent_pay` amount per daily window, in mint minor units.
    pub daily_limit: u64,
    /// Amount paid by the agent in the current window.
    pub spent_today: u64,
    /// Unix timestamp where the current daily window started.
    pub day_start: i64,
    pub paused: bool,
    /// Wallets (token account owners) the agent may pay. Max `MAX_PAYEES`.
    #[max_len(5)]
    pub allowed_payees: Vec<Pubkey>,
    pub bump: u8,
}

// `#[max_len(5)]` above and `MAX_PAYEES` must agree, or a full allowlist would not fit the account.
const _: () = assert!(
    <Vault as Space>::INIT_SPACE == 3 * 32 + 3 * 8 + 8 + 1 + (4 + 32 * MAX_PAYEES) + 1,
    "Vault::allowed_payees max_len must equal MAX_PAYEES"
);

impl Vault {
    /// Policy rules shared by `initialize_vault` and `set_policy`.
    pub fn validate_policy(
        per_tx_limit: u64,
        daily_limit: u64,
        allowed_payees: &[Pubkey],
    ) -> Result<()> {
        require!(
            per_tx_limit > 0 && per_tx_limit <= daily_limit,
            ErrorCode::InvalidLimits
        );
        require!(allowed_payees.len() <= MAX_PAYEES, ErrorCode::TooManyPayees);
        for (i, payee) in allowed_payees.iter().enumerate() {
            require!(
                !allowed_payees[..i].contains(payee),
                ErrorCode::DuplicatePayee
            );
        }
        Ok(())
    }

    /// Start a new daily window when at least one full day has passed since `day_start`.
    /// Windows stay aligned to the vault's creation time.
    pub fn roll_day(&mut self, now: i64) -> Result<()> {
        let elapsed = now
            .checked_sub(self.day_start)
            .ok_or(ErrorCode::MathOverflow)?;
        if elapsed >= SECONDS_PER_DAY {
            let whole_days = elapsed / SECONDS_PER_DAY;
            let advance = whole_days
                .checked_mul(SECONDS_PER_DAY)
                .ok_or(ErrorCode::MathOverflow)?;
            self.day_start = self
                .day_start
                .checked_add(advance)
                .ok_or(ErrorCode::MathOverflow)?;
            self.spent_today = 0;
        }
        Ok(())
    }
}

/// One payment made by the agent. PDA seeds: ["receipt", vault, memo_hash], so a memo_hash
/// (e.g. the hash of a paid-API quote nonce) can be paid at most once per vault.
#[account]
#[derive(InitSpace)]
pub struct Receipt {
    pub vault: Pubkey,
    /// Wallet that received the payment (owner of the destination token account).
    pub payee: Pubkey,
    pub amount: u64,
    pub memo_hash: [u8; 32],
    pub paid_at: i64,
    pub bump: u8,
}

#[event]
pub struct PaymentMade {
    pub vault: Pubkey,
    pub agent: Pubkey,
    pub payee: Pubkey,
    pub amount: u64,
    pub memo_hash: [u8; 32],
    pub spent_today: u64,
    pub paid_at: i64,
}
