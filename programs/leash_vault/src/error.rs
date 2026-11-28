use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("Vault is paused by its owner")]
    VaultPaused,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Payee is not on the vault's allowlist")]
    PayeeNotAllowed,
    #[msg("Amount exceeds the per-transaction limit")]
    ExceedsPerTxLimit,
    #[msg("Amount exceeds what is left of the daily limit")]
    ExceedsDailyLimit,
    #[msg("Limits must satisfy 0 < per_tx_limit <= daily_limit")]
    InvalidLimits,
    #[msg("Too many allowed payees")]
    TooManyPayees,
    #[msg("Allowed payees contain a duplicate")]
    DuplicatePayee,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}
