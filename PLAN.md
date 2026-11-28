# Plan: current slice

<!-- Rewritten at the end of Plan Mode for every slice. After /clear, a new session continues with "@PLAN.md". -->

## Done before this slice (walking skeleton)
- [x] Toolchain in WSL (Anchor 1.2.2, Solana 4.1.2); versions in `CLAUDE.md`
- [x] Anchor workspace `leash_vault` (template), `anchor build` + `anchor test` green locally
- [x] Next.js app in `app/` with dynamic `/api/health`; typecheck, lint, test, build green
- [x] CI workflow `.github/workflows/ci.yml`; public repo pushed
- [ ] Deploy wallet funded (user, faucet.solana.com) → `anchor deploy --provider.cluster devnet` → Program ID in README
- [ ] Vercel project linked (root `app/`)

## Slice 1: vault program core (money path)
Replace the template counter with the LeashPay vault. Classic SPL Token program only (no Token-2022) for the hackathon.

### Accounts (`programs/leash_vault/src/state.rs`)
- `Vault` PDA `["vault", owner]`: owner, agent, mint, per_tx_limit (u64), daily_limit (u64), spent_today (u64), day_start (i64), paused (bool), allowed_payees (Vec<Pubkey>, max 5), bump.
- Vault token account: ATA of (vault PDA, mint), created in `initialize_vault`.
- `Receipt` PDA `["receipt", vault, memo_hash]`: vault, payee, amount, memo_hash ([u8; 32]), paid_at (i64), bump. Paid for by the agent.

### Instructions (`programs/leash_vault/src/instructions/*.rs`)
| Instruction | Signer | Args | Effect |
| --- | --- | --- | --- |
| `initialize_vault` | owner | agent, per_tx_limit, daily_limit, allowed_payees | Create Vault + vault ATA; day_start = now |
| `deposit` | owner | amount | `transfer_checked` owner ATA → vault ATA |
| `set_policy` | owner | agent, per_tx_limit, daily_limit, allowed_payees | Replace policy (does not reset spent_today) |
| `set_paused` | owner | paused | Pause / unpause |
| `withdraw` | owner | amount | Vault PDA signs `transfer_checked` vault ATA → owner ATA |
| `agent_pay` | agent | amount, memo_hash | Checks below, then vault PDA signs transfer to payee ATA, creates Receipt, emits `PaymentMade` |

`agent_pay` check order: not paused → amount > 0 → payee token account mint == vault.mint → payee token account owner in allowed_payees → amount ≤ per_tx_limit → roll the day window (if now ≥ day_start + 86_400: day_start += whole days, spent_today = 0) → spent_today + amount ≤ daily_limit (checked_add) → spent_today += amount → transfer (the whole instruction is atomic, so a failed transfer rolls the counter back).

Policy validation (`initialize_vault`, `set_policy`): 0 < per_tx_limit ≤ daily_limit; allowed_payees ≤ 5 and no duplicates.

### Errors (`error.rs`)
`VaultPaused, ZeroAmount, PayeeNotAllowed, ExceedsPerTxLimit, ExceedsDailyLimit, InvalidLimits, TooManyPayees, DuplicatePayee, MathOverflow` (+ Anchor's own `has_one` / seeds / signer errors for wrong owner, wrong agent, wrong accounts).

### Tests (LiteSVM, `programs/leash_vault/tests/test_vault.rs`, 18 tests) — each rejection test is run with its guard removed to see it fail: `bash scripts/mutation-check.sh` → `docs/MUTATION_REPORT.md` (24/24 caught)
- [x] Happy path: init → deposit → agent_pay → payee balance, vault balance, receipt fields, spent_today
- [x] Exactly per_tx_limit passes; per_tx_limit + 1 → ExceedsPerTxLimit
- [x] Cumulative over daily_limit → ExceedsDailyLimit
- [x] Day rollover: warp Clock +86_400 s → spending allowed again (fixed clock values, never the real date)
- [x] Payee not in allowlist → PayeeNotAllowed
- [x] Paused → VaultPaused; unpaused → passes
- [x] Non-agent signer calls agent_pay → rejected
- [x] Non-owner calls set_policy / set_paused / withdraw → rejected
- [x] Same memo_hash twice → second payment fails (receipt exists)
- [x] Payee token account with another mint → rejected
- [x] Zero amount → ZeroAmount; per_tx > daily → InvalidLimits; 6 payees → TooManyPayees; duplicate → DuplicatePayee
- [x] Owner withdraw moves funds to owner
- [x] Added after review: substituted vault token account rejected; u64 overflow → MathOverflow; vault ATA pre-created by a third party does not block `initialize_vault` (`init_if_needed`)

### Then
- [ ] Redeploy to devnet (same Program ID), update IDL
- [ ] `ecc:rust-reviewer` + `harness-review` on the program before slice 2 builds on it (harness-review: round 1 CHANGES_REQUIRED, round 2 PASS)

## Notes for later slices
- Slice 3 (paid API): verify a payment from the `Receipt` account (seeds `["receipt", vault, memo_hash]`) and/or the transaction's `agent_pay` instruction data and token balance changes, not from the `PaymentMade` event: `emit!` writes to program logs, which RPCs can truncate.

## Verification gate
- [ ] `anchor build` and `anchor test` green, every test above present
- [ ] CI green on main
- [ ] `solana program show HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg -ud` shows the new deploy
