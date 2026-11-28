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
