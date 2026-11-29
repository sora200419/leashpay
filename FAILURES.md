# Failures

Full record of each mishap in this project. The rule distilled from each one lives in `CLAUDE.md` ("Mishaps and Prevention Rules"), in the global ledger `~/.claude/CLAUDE.md`, or is automated; the "Rule destination" line says which.

### F-001 · 2026-11-27 · `wsl --` re-parsed the command and ran `anchor init` in the wrong folder
- **Symptom**: `wsl -d Ubuntu -- bash -ic 'D=$(mktemp -d ...); cd "$D" && anchor init ...'` printed an empty `dir=` and created the workspace in the Windows OneDrive folder instead of `/tmp`.
- **Root cause**: Wrong assumption. `wsl -- <cmd>` hands the whole line to the distro's login shell, which expands `$VARS` and `$(...)` once before the inner `bash -c` runs; the command also starts in the Windows current directory.
- **Fix**: Use `wsl -d Ubuntu --exec bash -lic '...'`, which execs bash directly with no outer shell. Moved the stray workspace into `~/leashpay` (no deletes).
- **Verification**: `wsl --exec bash -c 'echo $HOME'` printed `/home/sora`; the OneDrive folder is empty again and the workspace is in `~/leashpay`.
- **Rule destination**: automated as `~/.claude/hooks/harness/harness-guard.js` (the `wsl` branch in `analyzeCommand`: `wsl ... --` with `$` in the command is stopped with the correct form). Test: scratchpad `guard-wsl.test.js`, failed 2/6 before the rule, 6/6 after.
- **Recurrences**: none.

### F-002 · 2026-11-27 · CI installed a different, incomplete toolchain than local
- **Symptom**: First CI run: program job failed at "Versions" with `anchor: command not found`; the installer summary showed `Anchor CLI: Not installed` and Solana CLI 4.4.1 (local is 4.1.2).
- **Root cause**: Not verified. The all-in-one installer was copied into CI on the assumption it behaves like it did locally: it does not pin versions, and run inside the checkout the repo's `rust-toolchain.toml` (Rust 1.89.0) applied, so its `avm` build failed.
- **Fix**: CI installs Solana CLI 4.1.2 from the Anza versioned installer and Anchor 1.2.2 via `avm`, built with `working-directory: /home/runner` (outside the repo).
- **Verification**: CI run 46005391757 on commit 3afabfd: program and app jobs both green.
- **Rule destination**: global ledger `~/.claude/CLAUDE.md` ("CI toolchains are pinned to local versions").
- **Recurrences**: none.

### F-003 · 2026-11-27 · anchor-spl 1.2.2 IDL build failed with trimmed features
- **Symptom**: `anchor build` compiled the program but IDL generation failed: `could not find token_interface in the crate root` in `anchor-spl-1.2.2/src/idl_build.rs`.
- **Root cause**: Wrong assumption that `default-features = false, features = ["token", "associated_token"]` is enough; anchor-spl's `idl_build.rs` always references `token_interface`, which is gated on the `token_2022` feature.
- **Fix**: Added `token_2022` to the anchor-spl features in `programs/leash_vault/Cargo.toml` (with a comment explaining why).
- **Verification**: `anchor build` exit 0; IDL lists all 6 instructions, 2 accounts, 1 event and 9 errors.
- **Rule destination**: project `CLAUDE.md` ("Mishaps and Prevention Rules").
- **Recurrences**: none.

### F-004 · 2026-11-27 · Restoring mutated files left a stale, guard-removed program binary
- **Symptom**: The referee's `anchor test` failed 14/15 (`non_owner_cannot_change_policy_pause_or_withdraw`): `target/deploy/leash_vault.so` (sha `f14eba88…`) still contained the last mutant, `set_paused` without its owner check, although every source file was restored byte for byte.
- **Root cause**: Not verified. The mutation script restored each file with `mv file.mutbak file`, which kept the backup's older mtime, so cargo/anchor considered the last build fresh and never recompiled; "sources restored" was checked, the binary was not.
- **Fix**: `scripts/mutation-check.sh` restores with `cp` + `touch`, requires every mutant's binary hash to differ from the baseline (else STALE), and finishes with a forced rebuild that must reproduce the baseline hash and pass the full suite. Forced a rebuild of the repo.
- **Verification**: After `touch` + `anchor build`: binary `c572b571…`, `anchor test` 15/15; later full mutation run with the new script (see `docs/MUTATION_REPORT.md`): final binary equals baseline, 18/18 pass.
- **Rule destination**: merged into the global ledger rule "Regression and rejection tests must first prove they catch the bug" (`touch` after restore and recheck the artifact hash).
- **Recurrences**: none.

### F-005 · 2026-11-28 · Withdraw transaction built inline in a React component, untested
- **Symptom**: harness-review R1 (Blocking): the withdraw instruction list (idempotent owner-ATA create + `withdraw`) lived in `Dashboard.tsx`; swapped arguments or order would pass every check.
- **Root cause**: Not verified by placement: the extra instruction was added while wiring the UI, where nothing is unit-tested, although CLAUDE.md requires full tests on the money path.
- **Fix**: `withdrawInstructions()` in `app/lib/leashpay/client.ts`; the component only calls it. Test checks order, program id, data byte, keys with signer/writable flags, withdraw accounts and amount.
- **Verification**: `pnpm -C app test` green; guard removal (owner/mint swap, ATA args swap, withdraw dropped) all caught; devnet run withdrew into a re-created ATA (sig `3Pj1EkuS…`, Finalized).
- **Rule destination**: project `CLAUDE.md` ("Mishaps and Prevention Rules").
- **Recurrences**: none.

### F-006 · 2026-11-28 · Sent transaction with unreadable confirmation reported as "expired, try again"
- **Symptom**: harness-review R2/R11 (Important): after the wallet returned a signature, a `confirmTransaction` throw (expiry, or a missed websocket notification) showed "expired, please try again" with no explorer link, a raw `TransactionError` object became "Unexpected error.", and with the RPC down web3.js 1.99 polls block height forever, holding the send lock.
- **Root cause**: Wrong assumption that a confirm error means the transaction did not land; web3.js reports "could not confirm" and "failed" the same way.
- **Fix**: `sendInstructions` races confirm against a 90 s deadline; any confirm error or timeout does one `getSignatureStatus` lookup: failed → error with signature, confirmed → success, otherwise `TransactionOutcomeUnknownError` with the signature ("check the explorer and refresh before trying again").
- **Verification**: 5 chain.test.ts cases (expiry → confirmed, not found, lookup fails, plain error object, never-settling confirm); each guard caught by removal.
- **Rule destination**: merged into the global ledger rule "Unknown money outcomes stay unknown; replays respect retention" (`~/.claude/CLAUDE.md`).
- **Recurrences**: none.

### F-007 · 2026-11-28 · Guessed the RPC error string for an unfunded fee payer
- **Symptom**: The "no devnet SOL" message matched `"AccountNotFound"`, but devnet simulation of a never-funded wallet answers `"InvalidAccountForFee"`; the raw error reached the UI and was only caught by the browser check.
- **Root cause**: Wrong assumption: the error string was written from memory instead of from a real devnet response.
- **Fix**: Regex and test use the observed string (kept the documented variants).
- **Verification**: Browser check against devnet showed the mapped message; `errors.test.ts` covers the exact string; guard removal caught.
- **Rule destination**: project `CLAUDE.md` ("Mishaps and Prevention Rules").
- **Recurrences**: none.

### F-008 · 2026-11-29 · A paid report that was not released had no recovery and allowed a second payment
- **Symptom**: harness-review R1 (Blocking): after the payment confirmed, a failed redemption told the user to "retry with the same proof" although they had no proof or retry button, and the agent could fetch a new quote and pay again in the same run.
- **Root cause**: Not verified past the happy path: the flow was designed around "pay, then receive", and "paid, not received" was only handled with a message to the model.
- **Fix**: A report payment's proof is streamed before sending; the console redeems it without paying; an undelivered report blocks further payments in the run.
- **Verification**: `tools.test.ts` "paid but not delivered" (redeems the streamed proof), `console.test.ts`; guards caught by removal; re-review PASS.
- **Rule destination**: project `CLAUDE.md` ("Mishaps and Prevention Rules").
- **Recurrences**: none.

### F-009 · 2026-11-29 · New route trusted one RPC read and an untested client-address header
- **Symptom**: harness-review R4 and R5 (Important): `/api/agent` refused on a single vault read, and the per-IP limit was only tested by calling the key function, never through the route.
- **Root cause**: Did not check the global ledger against the new route before writing it.
- **Fix**: Vault re-read up to 3 times, dashboard keeps a known vault, route test with Vercel's header shape and a masked log to check after deploying.
- **Verification**: `handler.test.ts` "a lagging RPC node" and "client identity through the route"; re-review PASS for R5. R4 stays open until a real deployed request is checked.
- **Rule destination**: already in the global ledger ("One read from a load-balanced RPC is not a fact", "Guards keyed on request-derived values follow the real request and the router").
- **Recurrences**: this entry is a recurrence of both global rules.

### F-010 · 2026-11-29 · `rm -rf` without confirmation, and file content passed through the shell
- **Symptom**: A scratch-folder command began with `rm -rf /tmp/lp-ui` (the folder did not exist; nothing was lost); later a multi-line test edit written inside `bash -c '...'` broke on quoting and ran nothing.
- **Root cause**: Did not apply two standing global rules while hurrying; no hook stopped the command when it was wrapped in `wsl --exec bash -c`.
- **Fix**: Told the user; redid the edits with the editor tools.
- **Verification**: `pnpm -C app test` 149 passed after the edits.
- **Rule destination**: already in the global ledger and "High-risk operations"; automation (teach `harness-guard.js` to look inside `wsl --exec bash -c` strings) proposed to the user, not done.
- **Recurrences**: file content through the shell is a recurrence of the global rule.
