# Plan: current slice

<!-- Rewritten at the end of Plan Mode for every slice. After /clear, a new session continues with "@PLAN.md". -->

## Slice
Walking skeleton: toolchain, empty Anchor program deployed to devnet, empty Next.js app on Vercel, CI running, public GitHub repo.

## Phase 1: chain and repo
- [ ] User installs toolchain in WSL Ubuntu (official installer); record versions in `CLAUDE.md`
- [ ] `anchor init` (program `leash_vault`) merged into this repo
- [ ] `solana config set -ud`; deploy keypair funded with devnet SOL
- [ ] `anchor build && anchor deploy --provider.cluster devnet`; Program ID into `README.md` and `CLAUDE.md`
- [ ] `git init`, first commit, public repo `leashpay` on GitHub, push

## Phase 2: app and CI
- [ ] Next.js app in `app/` with `/api/health`
- [ ] Vercel project linked to the repo (root directory `app/`)
- [ ] `.github/workflows/ci.yml`: program job (build + test) and app job (typecheck, lint, test, build)

## Verification gate
- [ ] `solana program show <PROGRAM_ID> -ud` shows the program
- [ ] `anchor build` and `pnpm -C app build` pass locally
- [ ] CI green on main
- [ ] Vercel URL opens and `/api/health` returns 200
