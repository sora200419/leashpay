//! LiteSVM tests for the LeashPay vault program.
//! The clock is always set explicitly (T0 = 2026-01-01T00:00:00Z); no test depends on the real date.

// LiteSVM's TransactionResult carries the full failed-transaction metadata; boxing it in test
// helpers would only add noise.
#![allow(clippy::result_large_err)]

use {
    anchor_lang::{
        prelude::{Clock, Pubkey},
        solana_program::{
            instruction::{AccountMeta, Instruction},
            program_option::COption,
            program_pack::Pack,
            system_program,
        },
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    anchor_spl::{
        associated_token::{self, get_associated_token_address},
        token::{
            self,
            spl_token::state::{Account as SplTokenAccount, AccountState, Mint as SplMint},
        },
    },
    leash_vault::{
        error::ErrorCode as VaultError,
        state::{Receipt, Vault},
    },
    litesvm::{types::TransactionResult, LiteSVM},
    solana_account::Account,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

const DECIMALS: u8 = 6;
const USDC: u64 = 1_000_000;
const T0: i64 = 1_767_225_600; // 2026-01-01T00:00:00Z
const DAY: i64 = 86_400;

fn memo(n: u8) -> [u8; 32] {
    [n; 32]
}

/// Asserts the transaction failed with `Custom(code)` and prints the logs otherwise.
fn assert_custom_err(res: TransactionResult, code: u32) {
    let failed = res.expect_err(&format!(
        "expected failure with Custom({code}), but it succeeded"
    ));
    let err = format!("{:?}", failed.err);
    assert!(
        err.contains(&format!("Custom({code})")),
        "expected Custom({code}), got {err}\nlogs: {:#?}",
        failed.meta.logs
    );
}

fn vault_err(e: VaultError) -> u32 {
    u32::from(e)
}

fn anchor_err(e: anchor_lang::error::ErrorCode) -> u32 {
    e as u32
}

struct Env {
    svm: LiteSVM,
    owner: Keypair,
    agent: Keypair,
    mint: Pubkey,
    owner_token: Pubkey,
    payee: Pubkey,
    payee_token: Pubkey,
    vault: Pubkey,
    vault_token: Pubkey,
}

impl Env {
    /// Fresh VM with the program, a mock USDC mint, an owner holding 1000 USDC and an empty payee account.
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!(concat!(
            env!("CARGO_TARGET_TMPDIR"),
            "/../deploy/leash_vault.so"
        ));
        svm.add_program(leash_vault::id(), bytes).unwrap();

        let owner = Keypair::new();
        let agent = Keypair::new();
        svm.airdrop(&owner.pubkey(), 10_000_000_000).unwrap();
        svm.airdrop(&agent.pubkey(), 10_000_000_000).unwrap();

        let mint = Pubkey::new_unique();
        set_mint(&mut svm, mint);
        let owner_token = set_token_account(&mut svm, owner.pubkey(), mint, 1_000 * USDC);
        let payee = Pubkey::new_unique();
        let payee_token = set_token_account(&mut svm, payee, mint, 0);

        let (vault, _) =
            Pubkey::find_program_address(&[b"vault", owner.pubkey().as_ref()], &leash_vault::id());
        let vault_token = get_associated_token_address(&vault, &mint);

        let mut env = Env {
            svm,
            owner,
            agent,
            mint,
            owner_token,
            payee,
            payee_token,
            vault,
            vault_token,
        };
        env.set_time(T0);
        env
    }

    /// Vault initialised with `per_tx`/`daily` (whole USDC), allowlist [payee], and 100 USDC deposited.
    fn ready(per_tx: u64, daily: u64) -> Self {
        let mut env = Env::new();
        let payees = vec![env.payee];
        env.init_vault(per_tx * USDC, daily * USDC, payees)
            .expect("init_vault");
        let ix = env.ix_deposit(100 * USDC);
        let owner = env.owner.insecure_clone();
        env.send(ix, &[&owner]).expect("deposit");
        env
    }

    fn set_time(&mut self, unix_timestamp: i64) {
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp = unix_timestamp;
        self.svm.set_sysvar::<Clock>(&clock);
    }

    /// Sends one instruction; the first signer pays fees. Expires the blockhash first so
    /// identical transactions are not rejected as duplicates.
    fn send(&mut self, ix: Instruction, signers: &[&Keypair]) -> TransactionResult {
        self.svm.expire_blockhash();
        let blockhash = self.svm.latest_blockhash();
        let msg = Message::new_with_blockhash(&[ix], Some(&signers[0].pubkey()), &blockhash);
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
        self.svm.send_transaction(tx)
    }

    fn init_vault(&mut self, per_tx: u64, daily: u64, payees: Vec<Pubkey>) -> TransactionResult {
        let ix = Instruction::new_with_bytes(
            leash_vault::id(),
            &leash_vault::instruction::InitializeVault {
                agent: self.agent.pubkey(),
                per_tx_limit: per_tx,
                daily_limit: daily,
                allowed_payees: payees,
            }
            .data(),
            leash_vault::accounts::InitializeVault {
                owner: self.owner.pubkey(),
                vault: self.vault,
                mint: self.mint,
                vault_token: self.vault_token,
                token_program: token::ID,
                associated_token_program: associated_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        let owner = self.owner.insecure_clone();
        self.send(ix, &[&owner])
    }

    fn ix_deposit(&self, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            leash_vault::id(),
            &leash_vault::instruction::Deposit { amount }.data(),
            leash_vault::accounts::Deposit {
                owner: self.owner.pubkey(),
                vault: self.vault,
                mint: self.mint,
                owner_token: self.owner_token,
                vault_token: self.vault_token,
                token_program: token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn ix_withdraw(&self, signer: Pubkey, to_token: Pubkey, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            leash_vault::id(),
            &leash_vault::instruction::Withdraw { amount }.data(),
            leash_vault::accounts::Withdraw {
                owner: signer,
                vault: self.vault,
                mint: self.mint,
                vault_token: self.vault_token,
                owner_token: to_token,
                token_program: token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn ix_set_policy(
        &self,
        signer: Pubkey,
        agent: Pubkey,
        per_tx: u64,
        daily: u64,
        payees: Vec<Pubkey>,
    ) -> Instruction {
        Instruction::new_with_bytes(
            leash_vault::id(),
            &leash_vault::instruction::SetPolicy {
                agent,
                per_tx_limit: per_tx,
                daily_limit: daily,
                allowed_payees: payees,
            }
            .data(),
            leash_vault::accounts::SetPolicy {
                owner: signer,
                vault: self.vault,
            }
            .to_account_metas(None),
        )
    }

    fn ix_set_paused(&self, signer: Pubkey, paused: bool) -> Instruction {
        Instruction::new_with_bytes(
            leash_vault::id(),
            &leash_vault::instruction::SetPaused { paused }.data(),
            leash_vault::accounts::SetPaused {
                owner: signer,
                vault: self.vault,
            }
            .to_account_metas(None),
        )
    }

    fn ix_agent_pay(
        &self,
        agent: Pubkey,
        payee_token: Pubkey,
        amount: u64,
        memo_hash: [u8; 32],
    ) -> Instruction {
        let (receipt, _) = Pubkey::find_program_address(
            &[b"receipt", self.vault.as_ref(), memo_hash.as_ref()],
            &leash_vault::id(),
        );
        Instruction::new_with_bytes(
            leash_vault::id(),
            &leash_vault::instruction::AgentPay { amount, memo_hash }.data(),
            leash_vault::accounts::AgentPay {
                agent,
                vault: self.vault,
                mint: self.mint,
                vault_token: self.vault_token,
                payee_token,
                receipt,
                token_program: token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    /// Agent pays `amount` (minor units) to the default payee with the given memo.
    fn pay(&mut self, amount: u64, memo_hash: [u8; 32]) -> TransactionResult {
        let ix = self.ix_agent_pay(self.agent.pubkey(), self.payee_token, amount, memo_hash);
        let agent = self.agent.insecure_clone();
        self.send(ix, &[&agent])
    }

    fn as_owner(&mut self, ix: Instruction) -> TransactionResult {
        let owner = self.owner.insecure_clone();
        self.send(ix, &[&owner])
    }

    fn funded_keypair(&mut self) -> Keypair {
        let kp = Keypair::new();
        self.svm.airdrop(&kp.pubkey(), 10_000_000_000).unwrap();
        kp
    }

    fn balance(&self, token_account: &Pubkey) -> u64 {
        let acc = self
            .svm
            .get_account(token_account)
            .expect("token account exists");
        SplTokenAccount::unpack(&acc.data).unwrap().amount
    }

    fn vault_state(&self) -> Vault {
        let acc = self.svm.get_account(&self.vault).expect("vault exists");
        Vault::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }
}

fn set_mint(svm: &mut LiteSVM, mint: Pubkey) {
    let state = SplMint {
        mint_authority: COption::Some(Pubkey::new_unique()),
        supply: 1_000_000 * USDC,
        decimals: DECIMALS,
        is_initialized: true,
        freeze_authority: COption::None,
    };
    let mut data = vec![0u8; SplMint::LEN];
    SplMint::pack(state, &mut data).unwrap();
    svm.set_account(
        mint,
        Account {
            lamports: 1_000_000_000,
            data,
            owner: token::ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
}

/// Writes an initialised token account at the owner's ATA address and returns that address.
fn set_token_account(svm: &mut LiteSVM, owner: Pubkey, mint: Pubkey, amount: u64) -> Pubkey {
    let address = get_associated_token_address(&owner, &mint);
    set_token_account_at(svm, address, owner, mint, amount);
    address
}

/// Writes an initialised token account at an arbitrary address (not necessarily an ATA).
fn set_token_account_at(
    svm: &mut LiteSVM,
    address: Pubkey,
    owner: Pubkey,
    mint: Pubkey,
    amount: u64,
) {
    let state = SplTokenAccount {
        mint,
        owner,
        amount,
        delegate: COption::None,
        state: AccountState::Initialized,
        is_native: COption::None,
        delegated_amount: 0,
        close_authority: COption::None,
    };
    let mut data = vec![0u8; SplTokenAccount::LEN];
    SplTokenAccount::pack(state, &mut data).unwrap();
    svm.set_account(
        address,
        Account {
            lamports: 1_000_000_000,
            data,
            owner: token::ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
}

/// Replaces every occurrence of `from` in the instruction's account list with `to`.
fn swap_account(mut ix: Instruction, from: Pubkey, to: Pubkey) -> Instruction {
    for meta in ix.accounts.iter_mut() {
        if meta.pubkey == from {
            meta.pubkey = to;
        }
    }
    ix
}

// ---------------------------------------------------------------- happy path

#[test]
fn happy_path_init_deposit_pay_records_receipt() {
    let mut env = Env::ready(5, 20);

    let v = env.vault_state();
    assert_eq!(v.owner, env.owner.pubkey());
    assert_eq!(v.agent, env.agent.pubkey());
    assert_eq!(v.mint, env.mint);
    assert_eq!(v.per_tx_limit, 5 * USDC);
    assert_eq!(v.daily_limit, 20 * USDC);
    assert_eq!(v.day_start, T0);
    assert!(!v.paused);
    assert_eq!(v.allowed_payees, vec![env.payee]);
    assert_eq!(env.balance(&env.vault_token), 100 * USDC);
    assert_eq!(env.balance(&env.owner_token), 900 * USDC);

    env.set_time(T0 + 60);
    env.pay(2 * USDC, memo(1)).expect("agent_pay");

    assert_eq!(env.balance(&env.payee_token), 2 * USDC);
    assert_eq!(env.balance(&env.vault_token), 98 * USDC);
    assert_eq!(env.vault_state().spent_today, 2 * USDC);

    let (receipt_addr, _) = Pubkey::find_program_address(
        &[b"receipt", env.vault.as_ref(), memo(1).as_ref()],
        &leash_vault::id(),
    );
    let acc = env.svm.get_account(&receipt_addr).expect("receipt exists");
    let r = Receipt::try_deserialize(&mut acc.data.as_slice()).unwrap();
    assert_eq!(r.vault, env.vault);
    assert_eq!(r.payee, env.payee);
    assert_eq!(r.amount, 2 * USDC);
    assert_eq!(r.memo_hash, memo(1));
    assert_eq!(r.paid_at, T0 + 60);
}

// ---------------------------------------------------------------- limits

#[test]
fn exactly_per_tx_limit_passes_and_one_unit_more_is_rejected() {
    let mut env = Env::ready(5, 20);

    assert_custom_err(
        env.pay(5 * USDC + 1, memo(1)),
        vault_err(VaultError::ExceedsPerTxLimit),
    );
    assert_eq!(env.balance(&env.payee_token), 0);

    env.pay(5 * USDC, memo(2)).expect("exactly per_tx_limit");
    assert_eq!(env.balance(&env.payee_token), 5 * USDC);
}

#[test]
fn cumulative_spend_over_daily_limit_is_rejected() {
    let mut env = Env::ready(5, 20);
    for i in 0..4 {
        env.pay(5 * USDC, memo(i)).expect("within daily limit");
    }
    assert_eq!(env.vault_state().spent_today, 20 * USDC);

    assert_custom_err(
        env.pay(1, memo(10)),
        vault_err(VaultError::ExceedsDailyLimit),
    );
    assert_eq!(env.balance(&env.payee_token), 20 * USDC);
}

#[test]
fn daily_limit_resets_after_a_full_day_only() {
    let mut env = Env::ready(5, 20);
    for i in 0..4 {
        env.pay(5 * USDC, memo(i)).expect("within daily limit");
    }

    env.set_time(T0 + DAY - 1);
    assert_custom_err(
        env.pay(USDC, memo(10)),
        vault_err(VaultError::ExceedsDailyLimit),
    );

    env.set_time(T0 + DAY);
    env.pay(5 * USDC, memo(11)).expect("new window");
    let v = env.vault_state();
    assert_eq!(v.day_start, T0 + DAY);
    assert_eq!(v.spent_today, 5 * USDC);

    // Several days later the window stays aligned to whole days from creation.
    env.set_time(T0 + 3 * DAY + 500);
    env.pay(USDC, memo(12)).expect("later window");
    let v = env.vault_state();
    assert_eq!(v.day_start, T0 + 3 * DAY);
    assert_eq!(v.spent_today, USDC);
}

// ---------------------------------------------------------------- allowlist, pause, signer

#[test]
fn payee_not_on_allowlist_is_rejected() {
    let mut env = Env::ready(5, 20);
    let stranger = Pubkey::new_unique();
    let mint = env.mint;
    let stranger_token = set_token_account(&mut env.svm, stranger, mint, 0);

    let ix = env.ix_agent_pay(env.agent.pubkey(), stranger_token, USDC, memo(1));
    let agent = env.agent.insecure_clone();
    assert_custom_err(
        env.send(ix, &[&agent]),
        vault_err(VaultError::PayeeNotAllowed),
    );
    assert_eq!(env.balance(&stranger_token), 0);
}

#[test]
fn paused_vault_rejects_payments_until_unpaused() {
    let mut env = Env::ready(5, 20);

    let ix = env.ix_set_paused(env.owner.pubkey(), true);
    env.as_owner(ix).expect("pause");
    assert!(env.vault_state().paused);
    assert_custom_err(env.pay(USDC, memo(1)), vault_err(VaultError::VaultPaused));

    let ix = env.ix_set_paused(env.owner.pubkey(), false);
    env.as_owner(ix).expect("unpause");
    env.pay(USDC, memo(2)).expect("unpaused");
    assert_eq!(env.balance(&env.payee_token), USDC);
}

#[test]
fn non_agent_signer_cannot_pay() {
    let mut env = Env::ready(5, 20);
    let attacker = env.funded_keypair();

    let ix = env.ix_agent_pay(attacker.pubkey(), env.payee_token, USDC, memo(1));
    assert_custom_err(
        env.send(ix, &[&attacker]),
        anchor_err(anchor_lang::error::ErrorCode::ConstraintHasOne),
    );
    assert_eq!(env.balance(&env.payee_token), 0);
}

#[test]
fn payee_token_account_of_another_mint_is_rejected() {
    let mut env = Env::ready(5, 20);
    let other_mint = Pubkey::new_unique();
    set_mint(&mut env.svm, other_mint);
    let payee = env.payee;
    let wrong_mint_token = set_token_account(&mut env.svm, payee, other_mint, 0);

    let ix = env.ix_agent_pay(env.agent.pubkey(), wrong_mint_token, USDC, memo(1));
    let agent = env.agent.insecure_clone();
    assert_custom_err(
        env.send(ix, &[&agent]),
        anchor_err(anchor_lang::error::ErrorCode::ConstraintTokenMint),
    );
}

#[test]
fn same_memo_hash_cannot_be_paid_twice() {
    let mut env = Env::ready(5, 20);
    env.pay(USDC, memo(7)).expect("first payment");

    // The receipt PDA for this memo already exists, so `init` fails in the system program.
    let failed = env
        .pay(USDC, memo(7))
        .expect_err("second payment with the same memo_hash must fail");
    assert!(
        failed
            .meta
            .logs
            .iter()
            .any(|l| l.contains("already in use")),
        "expected the receipt account to be already in use, got {:?}\nlogs: {:#?}",
        failed.err,
        failed.meta.logs
    );
    assert_eq!(env.balance(&env.payee_token), USDC);
    assert_eq!(env.vault_state().spent_today, USDC);
}

#[test]
fn zero_amounts_are_rejected() {
    let mut env = Env::ready(5, 20);
    assert_custom_err(env.pay(0, memo(1)), vault_err(VaultError::ZeroAmount));

    let ix = env.ix_deposit(0);
    assert_custom_err(env.as_owner(ix), vault_err(VaultError::ZeroAmount));

    let ix = env.ix_withdraw(env.owner.pubkey(), env.owner_token, 0);
    assert_custom_err(env.as_owner(ix), vault_err(VaultError::ZeroAmount));
}

// ---------------------------------------------------------------- policy validation

#[test]
fn invalid_limits_are_rejected_at_init() {
    let mut env = Env::new();
    let payees = vec![env.payee];
    assert_custom_err(
        env.init_vault(10, 5, payees.clone()),
        vault_err(VaultError::InvalidLimits),
    );
    assert_custom_err(
        env.init_vault(0, 5, payees),
        vault_err(VaultError::InvalidLimits),
    );
}

#[test]
fn too_many_or_duplicate_payees_are_rejected_at_init() {
    let mut env = Env::new();
    let six: Vec<Pubkey> = (0..6).map(|_| Pubkey::new_unique()).collect();
    assert_custom_err(
        env.init_vault(USDC, USDC, six),
        vault_err(VaultError::TooManyPayees),
    );

    let p = Pubkey::new_unique();
    assert_custom_err(
        env.init_vault(USDC, USDC, vec![p, p]),
        vault_err(VaultError::DuplicatePayee),
    );

    let five: Vec<Pubkey> = (0..5).map(|_| Pubkey::new_unique()).collect();
    env.init_vault(USDC, USDC, five)
        .expect("five payees is the maximum");
}

#[test]
fn set_policy_validates_and_applies_immediately() {
    let mut env = Env::ready(5, 20);
    env.pay(5 * USDC, memo(1)).expect("spend 5");

    let (owner, agent, payee) = (env.owner.pubkey(), env.agent.pubkey(), env.payee);
    let ix = env.ix_set_policy(owner, agent, 6 * USDC, 5 * USDC, vec![payee]);
    assert_custom_err(env.as_owner(ix), vault_err(VaultError::InvalidLimits));

    // Lowering the daily limit below what was already spent blocks further payments today.
    let ix = env.ix_set_policy(owner, agent, 5 * USDC, 5 * USDC, vec![payee]);
    env.as_owner(ix).expect("lower daily limit");
    assert_eq!(env.vault_state().spent_today, 5 * USDC);
    assert_custom_err(
        env.pay(1, memo(2)),
        vault_err(VaultError::ExceedsDailyLimit),
    );

    // Replacing the agent: the old agent is locked out, the new one can pay.
    let new_agent = env.funded_keypair();
    let ix = env.ix_set_policy(owner, new_agent.pubkey(), 5 * USDC, 20 * USDC, vec![payee]);
    env.as_owner(ix).expect("replace agent");
    assert_custom_err(
        env.pay(USDC, memo(3)),
        anchor_err(anchor_lang::error::ErrorCode::ConstraintHasOne),
    );
    let ix = env.ix_agent_pay(new_agent.pubkey(), env.payee_token, USDC, memo(4));
    env.send(ix, &[&new_agent]).expect("new agent pays");
}

// ---------------------------------------------------------------- owner-only instructions

#[test]
fn non_owner_cannot_change_policy_pause_or_withdraw() {
    let mut env = Env::ready(5, 20);
    let attacker = env.funded_keypair();
    let mint = env.mint;
    let attacker_token = set_token_account(&mut env.svm, attacker.pubkey(), mint, 0);
    let seeds_err = anchor_err(anchor_lang::error::ErrorCode::ConstraintSeeds);

    let ix = env.ix_set_policy(
        attacker.pubkey(),
        attacker.pubkey(),
        100 * USDC,
        100 * USDC,
        vec![attacker.pubkey()],
    );
    assert_custom_err(env.send(ix, &[&attacker]), seeds_err);

    let ix = env.ix_set_paused(attacker.pubkey(), true);
    assert_custom_err(env.send(ix, &[&attacker]), seeds_err);

    let ix = env.ix_withdraw(attacker.pubkey(), attacker_token, 10 * USDC);
    assert_custom_err(env.send(ix, &[&attacker]), seeds_err);

    let v = env.vault_state();
    assert_eq!(v.agent, env.agent.pubkey());
    assert!(!v.paused);
    assert_eq!(env.balance(&env.vault_token), 100 * USDC);
    assert_eq!(env.balance(&attacker_token), 0);
}

// ---------------------------------------------------------------- account substitution, overflow, griefing

#[test]
fn substituted_vault_token_account_is_rejected() {
    let mut env = Env::ready(5, 20);
    let (vault, mint) = (env.vault, env.mint);

    // A token account owned by the vault PDA but not at its ATA address.
    let fake = Pubkey::new_unique();
    set_token_account_at(&mut env.svm, fake, vault, mint, 50 * USDC);
    let ix = env.ix_agent_pay(env.agent.pubkey(), env.payee_token, USDC, memo(1));
    let ix = swap_account(ix, env.vault_token, fake);
    let agent = env.agent.insecure_clone();
    assert_custom_err(
        env.send(ix, &[&agent]),
        anchor_err(anchor_lang::error::ErrorCode::ConstraintAssociated),
    );

    // Another vault's token account as the withdraw source.
    let other_owner = Pubkey::new_unique();
    let (other_vault, _) =
        Pubkey::find_program_address(&[b"vault", other_owner.as_ref()], &leash_vault::id());
    let other_vault_token = set_token_account(&mut env.svm, other_vault, mint, 50 * USDC);
    let ix = env.ix_withdraw(env.owner.pubkey(), env.owner_token, 10 * USDC);
    let ix = swap_account(ix, env.vault_token, other_vault_token);
    assert_custom_err(
        env.as_owner(ix),
        anchor_err(anchor_lang::error::ErrorCode::ConstraintTokenOwner),
    );

    assert_eq!(env.balance(&fake), 50 * USDC);
    assert_eq!(env.balance(&other_vault_token), 50 * USDC);
    assert_eq!(env.balance(&env.payee_token), 0);
}

#[test]
fn daily_total_overflow_is_rejected_with_math_overflow() {
    let mut env = Env::new();
    let payees = vec![env.payee];
    env.init_vault(u64::MAX, u64::MAX, payees)
        .expect("max limits are valid");
    let ix = env.ix_deposit(100 * USDC);
    env.as_owner(ix).expect("deposit");

    env.pay(1, memo(1)).expect("small payment");
    // spent_today (1) + u64::MAX overflows: rejected by checked_add before any transfer.
    assert_custom_err(
        env.pay(u64::MAX, memo(2)),
        vault_err(VaultError::MathOverflow),
    );
    assert_eq!(env.vault_state().spent_today, 1);
    assert_eq!(env.balance(&env.payee_token), 1);
}

#[test]
fn initialize_succeeds_when_vault_token_account_was_created_by_someone_else() {
    let mut env = Env::new();
    let griefer = env.funded_keypair();

    // Anyone can create the ATA for (vault PDA, mint) before the owner initialises the vault.
    let create_idempotent = Instruction {
        program_id: associated_token::ID,
        accounts: vec![
            AccountMeta::new(griefer.pubkey(), true),
            AccountMeta::new(env.vault_token, false),
            AccountMeta::new_readonly(env.vault, false),
            AccountMeta::new_readonly(env.mint, false),
            AccountMeta::new_readonly(system_program::ID, false),
            AccountMeta::new_readonly(token::ID, false),
        ],
        data: vec![1], // CreateIdempotent
    };
    env.send(create_idempotent, &[&griefer])
        .expect("third party creates the vault ATA");

    let payees = vec![env.payee];
    env.init_vault(5 * USDC, 20 * USDC, payees)
        .expect("init must still succeed");
    let ix = env.ix_deposit(100 * USDC);
    env.as_owner(ix).expect("deposit");
    env.pay(USDC, memo(1)).expect("agent pays");
    assert_eq!(env.balance(&env.payee_token), USDC);
}

#[test]
fn owner_can_withdraw_even_while_paused() {
    let mut env = Env::ready(5, 20);
    let ix = env.ix_set_paused(env.owner.pubkey(), true);
    env.as_owner(ix).expect("pause");

    let ix = env.ix_withdraw(env.owner.pubkey(), env.owner_token, 30 * USDC);
    env.as_owner(ix).expect("withdraw");
    assert_eq!(env.balance(&env.vault_token), 70 * USDC);
    assert_eq!(env.balance(&env.owner_token), 930 * USDC);
}
