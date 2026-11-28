use anchor_lang::prelude::*;

/// Seed for the Vault PDA: ["vault", owner].
#[constant]
pub const VAULT_SEED: &[u8] = b"vault";

/// Seed for the Receipt PDA: ["receipt", vault, memo_hash].
#[constant]
pub const RECEIPT_SEED: &[u8] = b"receipt";

/// Maximum number of allowed payees per vault. Must match `#[max_len]` on `Vault::allowed_payees`.
pub const MAX_PAYEES: usize = 5;

/// Length of the daily spending window.
pub const SECONDS_PER_DAY: i64 = 86_400;
