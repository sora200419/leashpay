# LeashPay

On-chain spending guardrails for AI agents: an Anchor vault program that holds USDC for an owner and lets an AI agent spend it only within per-transaction, daily and payee limits enforced on-chain.

## Mode
Hackathon (Dev3pack Solana global hackathon). Hard deadline: **2026-11-29 13:00 MYT (UTC+8)**; feature freeze 2026-11-29 09:00 MYT.
Workflow: follow `~/.claude/skills/new-project/SOP.md` for this mode. Goal, scope and milestones: `docs/BRIEF.md`. Entities and invariants: `docs/DATA_MODEL.md`. UI direction and screens: `docs/DESIGN.md`. Permissions, threats and privacy claims: `docs/SECURITY.md`. Current slice: `PLAN.md`.

- MVP: keep it simple (KISS). Write the most direct code that works; no abstraction layers, caches or queues for future scale unless BRIEF asks for them.
- Exception: everything on the money / signing path (program instructions, agent payment route, paid-API verification) gets full tests and `harness-review`.

## Stack
- On-chain: Rust + Anchor 1.2.2 (`anchor-lang = "1.2.2"`), Solana CLI 4.1.2 (Agave), program toolchain pinned to Rust 1.89.0 by `rust-toolchain.toml` (host rustc 1.100.0), Surfpool 1.8.0. SPL Token (6-decimal devnet mock USDC mint created by script).
- Program tests: LiteSVM 0.15 Rust integration tests in `programs/leash_vault/tests/` (run by `anchor test` → `cargo test`); LiteSVM lets tests set the Clock sysvar.
- App: Next.js 16.4.6 (App Router) + React 19.3 + TypeScript 5.9 + Tailwind 4.3 + vitest 5.1, pnpm 10.10, Node 24 (nvm in WSL). Anchor TS client is `@anchor-lang/core` 1.x (not the old `@coral-xyz/anchor`). Next 16 has breaking changes: read `app/node_modules/next/dist/docs/` before writing Next code (see `app/AGENTS.md`).
- Agent: Claude API tool use in a Next.js route handler (load the `claude-api` skill before writing it).
- Hosting: Vercel (app + API routes, Git integration). Program: Solana devnet, deployed by script.

## Where things live
- Repo is inside WSL Ubuntu: `~/leashpay` (Windows: `\\wsl.localhost\Ubuntu\home\sora\leashpay`). Run every build, test and git command inside WSL, from Git Bash: `MSYS_NO_PATHCONV=1 wsl -d Ubuntu --exec bash -lic 'cd ~/leashpay && <cmd>'`. Use `--exec`: plain `wsl -- ...` re-parses the line in an outer shell, so `$VARS` expand too early and the command runs in the Windows cwd.
- `-lic` (login + interactive) is needed so nvm (node/pnpm) and avm (anchor) are on PATH.
- Anchor 1.2.2's prebuilt binary prints "weak version GLIBC_2.39 not found" on Ubuntu 22.04; it is a warning, build/test/deploy work.
- `sudo` in WSL needs the user's password: apt installs are done by the user, never by Claude.
- Pushing: WSL git has no GitHub credentials; push from Windows Git Bash with `git -c safe.directory="%(prefix)///wsl.localhost/Ubuntu/home/sora/leashpay" -C //wsl.localhost/Ubuntu/home/sora/leashpay push`.

## Common Commands (run in WSL from repo root)
- Install: `pnpm -C app install`
- Program build: `anchor build`
- Program test: `anchor test` (LiteSVM, no validator)
- App dev server: `pnpm -C app dev`
- Typecheck: `pnpm -C app typecheck` (`next typegen && tsc --noEmit`)
- Lint: `pnpm -C app lint`
- App test: `pnpm -C app test` (vitest)
- Build: `pnpm -C app build`
- Deploy program (devnet): `scripts/deploy-devnet.sh` — TODO
- Seed devnet mock USDC: `scripts/seed-devnet.ts` — TODO

## Environments
| | Local | Devnet / preview | Production demo |
| --- | --- | --- | --- |
| URL | http://localhost:3000 | Vercel preview per PR | https://leashpay-app.vercel.app |
| Chain network | localnet / LiteSVM in tests | devnet | devnet |
| Secrets from | `app/.env.local` | Vercel env vars | Vercel env vars |
| Deploys when | — | Every PR (preview) | Merge to main, after CI is green |

- Program ID: `HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg` (keypair `target/deploy/leash_vault-keypair.json`, gitignored; back it up, losing it means a new Program ID). Devnet: vault program (commit b3273a5, binary sha256 `19b88fcf…`) deployed 2026-11-28 in slot 527249890, verified by `solana program dump` matching the local `.so`; upgrade authority = deploy wallet; IDL uploaded by `anchor deploy`. Also in README.
- Deploy wallet (devnet): `9jZkfsiMPirmVgWyRhijWHYJBGGq6WLLzT4XKQ5Kw6o8` (`~/.config/solana/id.json` in WSL). Public devnet airdrop is rate-limited; the user funds it at faucet.solana.com.
- Mock USDC mint (devnet): `55Lt4YCgPQDWDuP2SC2t1RaEMiX7dEZGf9m5mgcUFp4W` (6 decimals, classic SPL Token, mint authority = deploy wallet; created by `scripts/create-mock-usdc.sh`). Give a wallet test USDC with `bash scripts/mint-mock-usdc.sh <mint> <wallet> <amount>`.
- After any program change: `anchor build && bash scripts/sync-idl.sh` (CI fails if `app/lib/leashpay/` is stale).
- Program deploys: by script to devnet only. Mainnet is out of scope and never deployed by CI or Claude.
- Live state comes from the platform's deploy records, `solana program show <ID> -ud` and logs, never inferred from config.

## Conventions
- Token amounts are `u64` in minor units (USDC = 6 decimals) on-chain and `bigint` / string in TS; never floats.
- All program arithmetic uses `checked_*`; every rejection is a named error in the program's error enum.
- API errors: `{ "error": { "code": "SNAKE_CASE", "message": "..." } }`, codes listed in `app/lib/errors.ts`.
- Validation: one Zod schema per request, shared by client and server.
- Tests use a fixed or warped clock, never the real date (daily-limit window).
- Logs never contain secrets, keypairs, API keys or auth headers; sanitise third-party (RPC, Claude) errors to name + first line before logging or returning them.
- Every RPC / Claude / fetch call has a timeout and an error message that names the cause.

## Git
- Branches: `feat/…`, `fix/…`, `chore/…`.
- Conventional Commits (`feat(program): …`, `feat(app): …`); one slice per commit.
- Never commit `.env*` (except `.env.example`), keypair JSON files or build output.

## Project Structure
- `programs/leash_vault/src/`: `lib.rs` (entry points), `state.rs` (Vault, Receipt, PaymentMade, policy + day-window logic), `error.rs`, `constants.rs`, `instructions/*.rs` (one file per instruction).
- `programs/leash_vault/tests/test_vault.rs`: LiteSVM tests; the program binary under test is `target/deploy/leash_vault.so`.
- `scripts/mutation-check.sh` → `docs/MUTATION_REPORT.md`: guard-removal check; rerun after any change to a guard, and whenever `cargo fmt` reflows guard lines (patterns are line-based).
- `app/`: Next.js 16 app (owner UI, agent and paid-API routes from slice 2 on).

## Red Lines
- Money and signing: Plan first, test limit edges / replay / wrong signer / paused / day rollover, then `harness-review` (+ `ecc:rust-reviewer` for the program).
- The agent key is a devnet-only keypair in env vars; it can only call `agent_pay`. Owner-only instructions check the owner signer on-chain.
- The paid API trusts nothing from the client: it re-reads the payment transaction from the chain and checks payee, amount, mint and quote nonce.
- Secrets only in `.env*` (ignored); `.env.example` keeps placeholders.

# Mishaps and Prevention Rules
<!-- Project-specific lessons from harness-postmortem. One rule, at most 2 sentences, with date and source. -->
- **[2026-11-27] anchor-spl features**: When trimming anchor-spl 1.2.x features → keep `token_2022` enabled, because its idl-build code references `token_interface` and `anchor build` fails without it. (F-003)
- **[2026-11-28] Money-path transactions live in lib**: When a UI action sends a transaction → build its whole instruction list in `app/lib/leashpay/` and test keys, order and data there; components only call it. (F-005)
- **[2026-11-28] Error strings come from real responses**: When mapping a Solana RPC or wallet error string → copy it from a real devnet response or log first, then write the regex and its test. (F-007)
- **[2026-11-29] Paid but not delivered**: When money moves before something is delivered → test "paid, delivery failed": the payer can redeem the same proof without paying, and no further payment is sent until then. (F-008)
