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
- [x] `scripts/create-mock-usdc.sh` + `scripts/mint-mock-usdc.sh <mint> <wallet> <amount>`: mint `55Lt4YCgPQDWDuP2SC2t1RaEMiX7dEZGf9m5mgcUFp4W` (6 decimals, authority = deploy wallet), recorded in `.env.example`, README, CLAUDE.md
- [x] `scripts/sync-idl.sh` (+ `--check` in CI): IDL and types copied to `app/lib/leashpay/`
- [x] `app/lib/leashpay/amounts.ts`: rejects ambiguous `4,500`, >6 decimals, zero, > u64 (each guard proven by removal)
- [x] `app/lib/leashpay/pda.ts`: vault, vault ATA and receipt addresses, seeds checked against the IDL constants
- [x] `app/lib/leashpay/errors.ts`: program / Anchor / token / wallet / RPC errors → one message; sanitised fallback
- [x] `app/lib/leashpay/client.ts`: owner instruction builders (`accountsStrict`, no network), `fetchVault`, `fetchReceipts`, `dailyWindow` (mirrors `roll_day`); tests check account order, flags and discriminators against the IDL, and u64 values above 2^53

### Phase 2: UI
- [x] `app/components/WalletProviders.tsx`: devnet RPC from `NEXT_PUBLIC_SOLANA_RPC_URL` with a 15 s fetch timeout, Wallet Standard auto-detect (no wallets bundle), react-ui modal, wallet errors through `describeError`
- [x] Dashboard (`app/components/Dashboard.tsx`): connect → no vault (create form) → vault panel (balance, leash meter: spent today / daily limit / next payment / reset time, paused badge) → actions (deposit, withdraw with idempotent owner-ATA create, policy edit, pause/resume) → activity feed (receipts, explorer links)
- [x] Every action (`lib/leashpay/chain.ts` `sendInstructions`): simulate first (program error before the wallet prompt), a page-wide module-level send lock (survives an account switch) + all buttons disabled while sending, confirmation capped at 90 s then looked up once ("outcome unknown" keeps the explorer link, never "try again"), status bar with explorer link or mapped error; Loading / Empty / Error states; after create, a stale "no vault" read is retried
- [x] Design tokens and direction filled in `docs/DESIGN.md` (`frontend-design` skill); 375px, focus ring, labels checked in the browser
- [x] Build fix: `turbopack.resolveAlias` maps `fs` to an empty module in browser bundles (Anchor's browser build references it in `NodeWallet.local()` only)

### Tests
- [x] vitest: amounts (valid, ambiguous separators, too many decimals, max u64), PDAs vs addresses derived in the program tests' way, error mapping, instruction builders (program id, account order, data discriminator) without RPC
- [x] vitest phase 2: form validation (`forms.test.ts`), send/simulate/confirm incl. unknown outcome after sending, balance reads and stale "not found" after create (`chain.test.ts`), withdraw instruction list (`client.test.ts`), program-aware error codes (`errors.test.ts`), devnet-only RPC (`config.test.ts`), view helpers (`view.test.ts`)
- [x] Guard removal (2026-11-28, scratch script: break one guard, run its test file, restore from backup and check the hash). All 23 caught:
  - `chain.ts`: simulation error stops before the wallet; confirmed-with-error reported; confirm error goes to the status lookup; failed status reported with signature; confirmed status accepted; 90 s confirmation deadline; post-create "no vault" retried; non-token account refused (all → `chain.test.ts`)
  - `client.ts` `withdrawInstructions`: ATA owner/mint swapped; ATA address args swapped; withdraw instruction dropped (→ `client.test.ts`)
  - `forms.ts`: per-tx > daily; duplicate payee; > 5 payees; owner as agent; amount above balance (→ `forms.test.ts`)
  - `errors.ts`: no-SOL fee payer; rent shortfall (`InsufficientFundsForRent`); System-program codes by failing program; `BlockhashNotFound`; unknown-outcome message (→ `errors.test.ts`, `chain.test.ts`)
  - `config.ts`: "devnet" word required; mainnet URL refused first (→ `config.test.ts`)
  - Not unit-testable: the page-wide send lock in `Dashboard.tsx` (UI event timing); covered by review only.
- [x] Devnet, scripted (`lib/leashpay/devnet.e2e.test.ts`, skipped unless `LEASHPAY_E2E_OWNER_KEYPAIR` is set; 2026-11-28, throwaway owner `7VWKwtJNFzjPiEXHU1nmEkbc4B5vxrxbw3bRRYiiYgik`, vault `6CiLMJ5SpukFoAp32sSkkGYzwVVYNdTFEsSbv3GQj9Qh`): create, duplicate create → "already exists", deposit 50, close owner ATA then withdraw 4 (ATA re-created), over-withdraw → "Not enough USDC", set_policy, per-tx > daily → InvalidLimits, pause, resume, receipts `[]`. 7/7 passed through `sendInstructions`; CLI check: withdraw `3Pj1EkuS…` Finalized, owner 4 USDC, vault ATA 46 USDC. Signatures: create `5CjF2Fuo…`, deposit `25Mmf4ek…`, withdraw `3Pj1EkuS…`, set-policy `86LhrHrG…`, pause `5PmLYhhK…`, resume `2WEHYHHE…`.
- [x] Browser (built-in, 2026-11-28, in-page Wallet Standard test wallet that cannot sign): landing, no-wallet hint, wallet modal, no-vault create form, all inline errors at once, real devnet simulation error for an unfunded wallet ("InvalidAccountForFee" → "no devnet SOL"), RPC read error state with retry, 375px, light/dark; vault panel of the scripted vault above (balance 46.00, meter 6/30, reset countdown, payees, prefilled policy editor, over-balance deposit blocked, empty activity feed, wallet rejection message)
- [x] Manual on devnet with real Phantom (2026-11-29, `localhost:3000`, owner `6XXoxVfj…eCp1`, vault `DQk55bbn…cR3g`): create, deposit 50, policy 6/20 then 5/20, pause, resume, withdraw 10, and a withdraw rejected in Phantom ("You rejected the request in your wallet"). Final state read with the Solana CLI: vault 40 USDC, wallet 60 USDC, 7 transactions on the vault (signatures in `docs/BRIEF.md`). Not covered: receipts (no agent payment yet).

## Slice 3: agent + paid API (core path steps 3, 4)
Started after the 09:00 MYT feature freeze (2026-11-29), on the user's instruction; scope cut to the demo path. No program change.

- [x] Paid API `app/app/api/report` (`lib/paid-api/`): HMAC quote (`resource, nonce, price, payee, mint, expiry`), memo_hash = sha256(nonce), verification from the transaction's `agent_pay` instruction + Receipt account (never the event)
- [x] Agent `app/app/api/agent` (`lib/agent/`): `@anthropic-ai/sdk` 1.14.0, `claude-opus-5-5` (effort low, server-side refusal fallback), manual tool loop (`fetch_report`, `pay_quote`, `send_payment`), owner signature, rate limits, size / step / time / payment caps, NDJSON events
- [x] `lib/agent/pay.ts`: the only agent signing path; rejected payments are sent (`skipPreflight`) so they are on-chain; outcomes paid / rejected / not_sent / unknown
- [x] Agent console panel (`components/AgentConsole.tsx`) and `agentPayInstructions` in `lib/leashpay/client.ts`
- [x] `scripts/setup-local-env.sh`: creates `app/.env.local` and devnet keypairs outside the repo
- [x] Devnet, scripted model: steps 3-5 through the route's handler, 6/6 (signatures in `docs/BRIEF.md`). The known 2× daily-limit window property is documented in `docs/SECURITY.md`.
- [x] Devnet with the real Claude model, locally and against https://leashpay-app.vercel.app (6/6 each; signatures in `docs/BRIEF.md`). `LEASHPAY_E2E_URL` points the test at a deployed site.
- [x] Vercel project `leashpay-app` linked to GitHub (deploys on push to main)
- [ ] Devnet with the real Phantom vault through the agent console
- Not done (cut for time): faucet for judges; `parseUsdc("4.500")` ambiguity.

### Guard removal (2026-11-29)
Scratch script: back up one file, remove one guard, run its test file, restore from the backup, touch, compare hashes. All 59 caught (44, then 15 added for the referee's findings).
- Referee fixes: undelivered report blocks further payments; that flag set before reading the report; no payment / no model call after the browser left; stream cancel noticed; signature reported before sending; agent wallet named when it has no SOL; underfunded vault named; declined fallback output neither run nor replayed; vault re-read before refusing; route limits by client address; client address masked in logs; known vault kept over a stale read (`chain.test.ts`); redeem proof dropped once the report arrived or the payment was rejected
- `lib/paid-api/handler.test.ts`: quote HMAC checked; quote expiry; proof size; failed transaction refused; instruction of the vault program; agent_pay discriminator; memo_hash = hash(nonce); amount; mint; receipt address; receipt payee; lagging node retried; RPC error sanitised in logs
- `lib/agent/pay.test.ts`: no send on a transaction-level error; rejections sent on-chain; on-chain error reported as rejected; unreadable result is unknown; send error still looked up
- `lib/agent/tools.test.ts`: a quote is paid once; unknown outcome blocks payments; two payments per run; no late payment; thrown payment is unknown; model input validated; only own tool names
- `lib/agent/handler.test.ts`: per-client rate limit; global rate limit; declared body size; actual body size; owner signature required; signature verified; authorization expiry; authorization lifetime cap; vault agent = server agent; vault mint; model call limit; run time budget; truncated answer not executed; refusal handled; Claude error not echoed; proxy headers only on Vercel; short HMAC secret refused
- `lib/agent/console.test.ts`: sixth payee refused; unresolved payment surfaced
- Program rejections (paused, per-payment, daily cap, payee) are guarded on-chain and covered by `docs/MUTATION_REPORT.md`; the app only names them.

## Open from the slice 3 review
- Live check (2026-11-29): forged IP headers do not get a new rate-limit bucket (requests 9-11 of a burst got 429). Still to do: compare the masked "agent request from client" line in the Vercel logs with your own address (it must not say `unknown`); close a tab mid-run and read the logs to see whether the disconnect reaches the function.
- Not adopted (deadline): the redeem box does not show the quote's expiry and keeps one proof; `redeemReport` has no test; the agent request schema is not shared with the client.

## Verification gate (slice 3)
- [x] `pnpm -C app typecheck && pnpm -C app lint && pnpm -C app test && pnpm -C app build` green (149 passed, 13 devnet-only skipped)
- [x] harness-review PASS (2 rounds)
- [x] CI green on main (commit 3632cf1, run 46214192264: program and app jobs)
- [x] Owner path done by hand on devnet with Phantom; transactions visible on Solana Explorer (slice 2)
