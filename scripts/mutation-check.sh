#!/usr/bin/env bash
# Guard-removal check for the leash_vault program: every rejection test must FAIL when its guard
# is removed. Run from the repo root inside WSL/Linux:  bash scripts/mutation-check.sh
#
# Per mutation: back up only the mutated file, apply a sed edit (must change the file), rebuild,
# require the program binary hash to differ from the baseline (else the run is STALE), run the
# named test (must fail), restore with cp + touch (so cargo rebuilds; never git checkout).
# At the end: rebuild must reproduce the baseline hash and the full suite must pass.
# Writes docs/MUTATION_REPORT.md.
set -uo pipefail
cd "$(dirname "$0")/.."
SRC=programs/leash_vault/src
SO=target/deploy/leash_vault.so
REPORT=docs/MUTATION_REPORT.md
LOGDIR=$(mktemp -d /tmp/mutation-XXXX)
FAILS=0
ROWS=()

so_hash() { sha256sum "$SO" | cut -c1-16; }

fresh_build() {
  find "$SRC" -name '*.rs' -exec touch {} +
  anchor build >"$LOGDIR/build.log" 2>&1
}

# Interrupt safety: a killed run must never leave a guard-removed source or binary behind.
# Restores every pending backup with cp + touch; on a signal also rebuilds so target/ is clean.
restore_pending() {
  local b
  while IFS= read -r b; do
    [ -n "$b" ] || continue
    cp "$b" "${b%.mutbak}" && rm "$b" && touch "${b%.mutbak}" && echo "restored ${b%.mutbak}"
  done < <(find "$SRC" -name '*.mutbak')
}
on_signal() {
  trap - INT TERM EXIT
  echo "interrupted: restoring sources and rebuilding the clean program"
  restore_pending
  if fresh_build; then echo "clean rebuild done: so=$(so_hash)"; else echo "CLEAN REBUILD FAILED: run anchor build before using target/"; fi
  exit 130
}
trap on_signal INT TERM
trap restore_pending EXIT

if ! fresh_build; then echo "baseline build failed, see $LOGDIR/build.log"; exit 1; fi
BASE=$(so_hash)
if ! anchor test >"$LOGDIR/baseline-test.log" 2>&1; then echo "baseline tests fail, see $LOGDIR/baseline-test.log"; exit 1; fi
BASE_PASSED=$(grep -oE "[0-9]+ passed" "$LOGDIR/baseline-test.log" | sort -n | tail -1)
echo "baseline: so=$BASE tests: $BASE_PASSED"

mutate() {
  local id="$1" file="$2" expr="$3" test="$4" guard="$5"
  cp "$file" "$file.mutbak"
  sed -i -e "$expr" "$file"
  local result detail=""
  if cmp -s "$file" "$file.mutbak"; then
    result="INVALID (sed did not change the file)"; FAILS=$((FAILS + 1))
  elif ! anchor build >"$LOGDIR/$id-build.log" 2>&1; then
    result="BUILD-FAILED"; FAILS=$((FAILS + 1))
  elif [ "$(so_hash)" = "$BASE" ]; then
    result="STALE (binary unchanged)"; FAILS=$((FAILS + 1))
  elif cargo test -p leash_vault --test test_vault "$test" -- --exact >"$LOGDIR/$id-test.log" 2>&1; then
    result="SURVIVED"; FAILS=$((FAILS + 1))
  else
    result="caught"
    detail=$(grep -m1 -E "expected|must|assertion|left:" "$LOGDIR/$id-test.log" | sed 's/|/\\|/g' | cut -c1-160)
  fi
  local mutant_so
  mutant_so=$(so_hash)
  cp "$file.mutbak" "$file" && rm "$file.mutbak" && touch "$file"
  ROWS+=("| $id | $guard | \`$test\` | $result (mutant so $mutant_so) | ${detail} |")
  echo "$id $result"
}

AP=$SRC/instructions/agent_pay.rs
mutate M01 "$AP" '/require!(!vault.paused, ErrorCode::VaultPaused);/d' paused_vault_rejects_payments_until_unpaused "agent_pay: paused check"
mutate M02 "$AP" '/require!(amount > 0, ErrorCode::ZeroAmount);/d' zero_amounts_are_rejected "agent_pay: zero amount"
mutate M03 "$AP" 's/vault.allowed_payees.contains(&payee),/true,/' payee_not_on_allowlist_is_rejected "agent_pay: payee allowlist"
mutate M04 "$AP" '/require!(amount <= vault.per_tx_limit, ErrorCode::ExceedsPerTxLimit);/d' exactly_per_tx_limit_passes_and_one_unit_more_is_rejected "agent_pay: per-tx limit"
mutate M05 "$AP" 's/        spent_after <= vault.daily_limit,/        true,/' cumulative_spend_over_daily_limit_is_rejected "agent_pay: daily limit"
mutate M06 "$AP" '/vault.spent_today = spent_after;/d' cumulative_spend_over_daily_limit_is_rejected "agent_pay: spent_today update"
mutate M07 "$SRC/state.rs" 's/if elapsed >= SECONDS_PER_DAY {/if elapsed > SECONDS_PER_DAY {/' daily_limit_resets_after_a_full_day_only "roll_day: resets at exactly 24h"
mutate M08 "$SRC/state.rs" 's/if elapsed >= SECONDS_PER_DAY {/if elapsed >= SECONDS_PER_DAY - 1 {/' daily_limit_resets_after_a_full_day_only "roll_day: not before 24h"
mutate M09 "$AP" '/has_one = agent,/d' non_agent_signer_cannot_pay "agent_pay: has_one agent"
mutate M10 "$AP" 's/#\[account(mut, token::mint = mint)\]/#[account(mut)]/' payee_token_account_of_another_mint_is_rejected "agent_pay: payee token mint"
mutate M11 "$AP" 's/seeds = \[RECEIPT_SEED, vault.key().as_ref(), memo_hash.as_ref()\],/seeds = [RECEIPT_SEED, vault.key().as_ref(), \&payee_token.amount.to_le_bytes()],/' same_memo_hash_cannot_be_paid_twice "agent_pay: receipt keyed by memo_hash"
mutate M12 "$SRC/state.rs" 's/per_tx_limit > 0 \&\& per_tx_limit <= daily_limit,/per_tx_limit > 0 || daily_limit == 0,/' invalid_limits_are_rejected_at_init "policy: per_tx <= daily"
mutate M13 "$SRC/state.rs" 's/per_tx_limit > 0 \&\& per_tx_limit <= daily_limit,/per_tx_limit <= daily_limit,/' invalid_limits_are_rejected_at_init "policy: per_tx > 0"
mutate M14 "$SRC/state.rs" '/require!(allowed_payees.len() <= MAX_PAYEES, ErrorCode::TooManyPayees);/d' too_many_or_duplicate_payees_are_rejected_at_init "policy: max payees"
mutate M15 "$SRC/state.rs" 's/!allowed_payees\[..i\].contains(payee),/true,/' too_many_or_duplicate_payees_are_rejected_at_init "policy: duplicate payees"
mutate M16 "$SRC/instructions/deposit.rs" '/require!(amount > 0, ErrorCode::ZeroAmount);/d' zero_amounts_are_rejected "deposit: zero amount"
mutate M17 "$SRC/instructions/withdraw.rs" '/require!(amount > 0, ErrorCode::ZeroAmount);/d' zero_amounts_are_rejected "withdraw: zero amount"
mutate M18 "$SRC/instructions/set_policy.rs" 's/seeds = \[VAULT_SEED, owner.key().as_ref()\],/seeds = [VAULT_SEED, vault.owner.as_ref()],/; /has_one = owner$/d; s/bump = vault.bump,/bump = vault.bump/' non_owner_cannot_change_policy_pause_or_withdraw "set_policy: owner only"
mutate M19 "$SRC/instructions/set_paused.rs" 's/seeds = \[VAULT_SEED, owner.key().as_ref()\],/seeds = [VAULT_SEED, vault.owner.as_ref()],/; /has_one = owner$/d; s/bump = vault.bump,/bump = vault.bump/' non_owner_cannot_change_policy_pause_or_withdraw "set_paused: owner only"
mutate M20 "$SRC/instructions/withdraw.rs" '/seeds = \[VAULT_SEED, owner.key().as_ref()\],/d; /bump = vault.bump,/d; /has_one = owner,/d' non_owner_cannot_change_policy_pause_or_withdraw "withdraw: owner only"
mutate M21 "$SRC/instructions/initialize_vault.rs" 's/init_if_needed,/init,/' initialize_succeeds_when_vault_token_account_was_created_by_someone_else "initialize_vault: pre-created vault ATA"
mutate M22 "$AP" 's/\.checked_add(amount)$/.checked_add(amount).or(Some(u64::MAX))/' daily_total_overflow_is_rejected_with_math_overflow "agent_pay: checked_add overflow"
mutate M23 "$AP" 's/associated_token::mint = mint,/token::mint = mint,/; s/associated_token::authority = vault,/token::authority = vault/; /associated_token::token_program = token_program/d' substituted_vault_token_account_is_rejected "agent_pay: vault_token must be the vault ATA"
mutate M24 "$SRC/instructions/withdraw.rs" '0,/associated_token::mint = mint,/s//token::mint = mint/; 0,/associated_token::authority = vault,/{/associated_token::authority = vault,/d}; /associated_token::token_program = token_program/d' substituted_vault_token_account_is_rejected "withdraw: vault_token must be the vault ATA"

# Final: everything restored, binary back to baseline, full suite green.
LEFTOVER=$(find "$SRC" -name '*.mutbak')
fresh_build || { echo "final build failed"; FAILS=$((FAILS + 1)); }
FINAL=$(so_hash)
if anchor test >"$LOGDIR/final-test.log" 2>&1; then FINAL_TESTS="pass ($(grep -oE "[0-9]+ passed" "$LOGDIR/final-test.log" | sort -n | tail -1))"; else FINAL_TESTS="FAIL"; FAILS=$((FAILS + 1)); fi
[ "$FINAL" = "$BASE" ] || { echo "final binary $FINAL differs from baseline $BASE"; FAILS=$((FAILS + 1)); }
[ -z "$LEFTOVER" ] || { echo "leftover backups: $LEFTOVER"; FAILS=$((FAILS + 1)); }

{
  echo "# Guard-removal (mutation) report"
  echo
  echo "Generated by \`scripts/mutation-check.sh\` on $(date -u +%Y-%m-%dT%H:%MZ). Each row removes one guard, rebuilds"
  echo "(the binary hash must change), and runs the test that should catch it; the test must fail."
  echo
  echo "- Baseline: binary \`$BASE\`, tests: $BASE_PASSED"
  echo "- After restoring all files: binary \`$FINAL\` (must equal baseline), tests: $FINAL_TESTS"
  echo "- Problems (survived / stale / invalid / build-failed / restore): $FAILS"
  echo
  echo "| ID | Guard removed | Test | Result | Failing assertion |"
  echo "| --- | --- | --- | --- | --- |"
  printf '%s\n' "${ROWS[@]}"
} > "$REPORT"
echo "report: $REPORT (logs in $LOGDIR); problems: $FAILS"
exit $(( FAILS > 0 ? 1 : 0 ))
