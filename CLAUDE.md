# LeashPay

On-chain spending guardrails for AI agents: an Anchor vault program that holds USDC for an owner and lets an AI agent spend it only within per-transaction, daily and payee limits enforced on-chain.

## Mode
Hackathon (Dev3pack Solana global hackathon). Hard deadline: **2026-11-29 13:00 MYT (UTC+8)**; feature freeze 2026-11-29 09:00 MYT.
Workflow: follow `~/.claude/skills/new-project/SOP.md` for this mode. Goal, scope and milestones: `docs/BRIEF.md`. Entities and invariants: `docs/DATA_MODEL.md`. UI direction and screens: `docs/DESIGN.md`. Permissions, threats and privacy claims: `docs/SECURITY.md`. Current slice: `PLAN.md`.

- MVP: keep it simple (KISS). Write the most direct code that works; no abstraction layers, caches or queues for future scale unless BRIEF asks for them.
- Exception: everything on the money / signing path (program instructions, agent payment route, paid-API verification) gets full tests and `harness-review`.

## Stack
- On-chain: Rust + Anchor (versions: TODO, record from `anchor --version` / `solana --version` after install), SPL Token (6-decimal devnet mock USDC mint created by script).
- Program tests: TODO (LiteSVM or bankrun so the clock can be moved; decide from `anchor init --help` options).
- App: Next.js (App Router) + TypeScript + Tailwind + Solana wallet adapter (Phantom), Anchor TS client generated from the IDL.
- Agent: Claude API tool use in a Next.js route handler (load the `claude-api` skill before writing it).
- Hosting: Vercel (app + API routes, Git integration). Program: Solana devnet, deployed by script.

## Where things live
- Repo is inside WSL Ubuntu: `~/leashpay` (Windows: `\\wsl.localhost\Ubuntu\home\sora\leashpay`). Run every build, test and git command inside WSL, e.g. from Git Bash: `MSYS_NO_PATHCONV=1 wsl -d Ubuntu -- bash -lc 'cd ~/leashpay && <cmd>'`.
- `sudo` in WSL needs the user's password: apt installs are done by the user, never by Claude.

## Common Commands (run in WSL from repo root)
- Install: `pnpm install` (app) — TODO confirm after scaffold
- Program build: `anchor build`
- Program test: `anchor test` — TODO confirm test runner
- App dev server: `pnpm -C app dev`
- Typecheck: `pnpm -C app typecheck`
- Lint: `pnpm -C app lint`
- App test: `pnpm -C app test`
- Build: `pnpm -C app build`
- Deploy program (devnet): `scripts/deploy-devnet.sh` — TODO
- Seed devnet mock USDC: `scripts/seed-devnet.ts` — TODO

## Environments
| | Local | Devnet / preview | Production demo |
| --- | --- | --- | --- |
| URL | http://localhost:3000 | Vercel preview per PR | TODO (Vercel prod URL) |
| Chain network | localnet / LiteSVM in tests | devnet | devnet |
| Secrets from | `app/.env.local` | Vercel env vars | Vercel env vars |
| Deploys when | — | Every PR (preview) | Merge to main, after CI is green |

- Program ID (devnet): TODO — also in README.
- Mock USDC mint (devnet): TODO.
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
TODO: fill in after the first slice (planned: `programs/leash_vault`, `tests/`, `app/`, `scripts/`).

## Red Lines
- Money and signing: Plan first, test limit edges / replay / wrong signer / paused / day rollover, then `harness-review` (+ `ecc:rust-reviewer` for the program).
- The agent key is a devnet-only keypair in env vars; it can only call `agent_pay`. Owner-only instructions check the owner signer on-chain.
- The paid API trusts nothing from the client: it re-reads the payment transaction from the chain and checks payee, amount, mint and quote nonce.
- Secrets only in `.env*` (ignored); `.env.example` keeps placeholders.

# Mishaps and Prevention Rules
<!-- Project-specific lessons from harness-postmortem. One rule, at most 2 sentences, with date and source. -->
