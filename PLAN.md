# Plan: current slice

<!-- Rewritten at the end of Plan Mode for every slice. After /clear, a new session continues with "@PLAN.md". -->

## Done
- [x] Walking skeleton: toolchain, workspace, Next.js app, CI, public repo, program on devnet.
- [x] Slice 1: vault program (commit b3273a5). 18 LiteSVM tests, 24/24 guards caught (`docs/MUTATION_REPORT.md`), harness-review PASS (2 rounds) + ecc:rust-reviewer, deployed to devnet slot 527249890 and verified byte-for-byte. Contract details: `programs/leash_vault/src/`, `docs/DATA_MODEL.md`, `docs/SECURITY.md`.
- [ ] Vercel project linked (root `app/`): needs the user (account and login) — do before slice 2 ships.

## Slice 2: owner web UI (core path steps 1, 2, 5)
Owner connects Phantom on devnet, creates a vault, deposits mock USDC, sets the policy, pauses/unpauses, withdraws, and sees the vault state and every agent payment (receipts). No agent or paid API yet (slice 3).

### Stack (decided 2026-11-28)
web3.js 1.x line + Anchor's own client, because `@anchor-lang/core` 1.2.2 (matches the program's Anchor version) depends on `@solana/web3.js ^1.69`, and the wallet adapter peers on `^1.99`:
- `@solana/web3.js` 1.99.0, `@anchor-lang/core` 1.2.2, `@solana/spl-token` 0.4.15
- `@solana/wallet-adapter-react` 0.15.40, `@solana/wallet-adapter-react-ui` 0.9.40, `@solana/wallet-adapter-base` 0.9.28 (Phantom via Wallet Standard auto-detect; no wallets bundle)
- `zod` 4 for form validation
- Not chosen: `@solana/kit` 8 + `@solana/react` (needs react ^19.3.1, we have 19.3.0, plus a Codama client) — more setup than the deadline allows.

### Phase 1: chain helpers and devnet data
- [ ] `scripts/create-mock-usdc.ts` + `scripts/mint-mock-usdc.ts <wallet> <amount>`: 6-decimal mint, authority = deploy wallet; mint address into `.env.example` comments, README, CLAUDE.md
- [ ] `scripts/sync-idl.sh`: copy `target/idl/leash_vault.json` + `target/types/leash_vault.ts` to `app/lib/leashpay/`; CI program job fails if the copies differ from a fresh build
- [ ] `app/lib/leashpay/amounts.ts`: parse a typed USDC amount to minor units (`bigint`) and format back. Accept `1234.56`; reject ambiguous `4,500`, more than 6 decimals, negatives, empty (global rule: never guess number formats)
- [ ] `app/lib/leashpay/pda.ts`: vault, vault ATA and receipt addresses
- [ ] `app/lib/leashpay/errors.ts`: program error code → message (6000–6008 and Anchor constraint codes the UI can hit); wallet/RPC errors sanitised to name + first line
- [ ] `app/lib/leashpay/client.ts`: build each owner instruction with `Program.methods…instruction()`; read Vault and Receipts (`program.account.receipt.all` filtered by vault)

### Phase 2: UI
- [ ] `app/components/WalletProviders.tsx` (client component, devnet RPC from `NEXT_PUBLIC_SOLANA_RPC_URL`)
- [ ] Dashboard page: connect → no vault (create form: agent address, per-tx, daily, payees) → vault panel (balance, spent today / daily limit, window reset time, paused badge) → actions (deposit, policy, pause toggle, withdraw) → activity feed (receipts, explorer links)
- [ ] Every action: disabled while sending, Loading / Empty / Error states (DESIGN.md), explorer link on success, program error name on failure
- [ ] Design direction from `docs/DESIGN.md`; mockup via the `frontend-design` skill

### Tests
- [ ] vitest: amounts (valid, ambiguous separators, too many decimals, max u64), PDAs vs addresses derived in the program tests' way, error mapping, instruction builders (program id, account order, data discriminator) without RPC
- [ ] Manual on devnet: full owner path with Phantom, recorded in the BRIEF demo script

## Notes for later slices
- Slice 3 (paid API): verify a payment from the `Receipt` account (seeds `["receipt", vault, memo_hash]`) and/or the transaction's `agent_pay` instruction data and token balance changes, not from the `PaymentMade` event: `emit!` writes to program logs, which RPCs can truncate.
- Known program property (rust review F4): the fixed 24 h window lets an agent spend up to 2× `daily_limit` across a window boundary. Document in SECURITY.md before submission.

## Verification gate
- [ ] `pnpm -C app typecheck && pnpm -C app lint && pnpm -C app test && pnpm -C app build` green
- [ ] CI green on main
- [ ] Owner path done by hand on devnet with Phantom; transactions visible on Solana Explorer
