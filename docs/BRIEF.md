# Brief: LeashPay

## Goal
Let people give an AI agent a stablecoin budget without giving it their wallet. A Solana program holds the USDC and enforces the owner's rules (per-transaction cap, daily cap, allowed payees, pause) on-chain, so even a misbehaving or prompt-injected agent cannot overspend.

## Who uses or judges it
- Users: people and teams running AI agents that need to pay for APIs or services (machine payments).
- Judges: Dev3pack Solana hackathon — tracks Best App Overall, Best Agentic App, Best DeFi App, Superteam Malaysia local track.

## Deadline
2026-11-29 13:00 MYT (UTC+8) — "Project Submission" session 13:00–15:00 on the Asia/Singapore schedule. Feedback session 2026-11-28 21:00–23:00 MYT.

## Core user path
1. Owner connects Phantom (devnet), creates a vault for an agent, deposits mock USDC.
2. Owner sets the policy: per-transaction cap, daily cap, allowed payees; can pause.
3. Agent gets a task in natural language, hits a paid API (HTTP 402 with a price quote), pays through the vault with `agent_pay`, retries with the transaction signature and receives the data.
4. Agent is asked to overspend or pay an unknown address: the program rejects it; the UI shows the reason and the explorer link.
5. Owner sees every payment (receipt) in the activity feed and can withdraw the rest.

## Acceptance criteria
- [ ] Program deployed on devnet; Program ID in README and CLAUDE.md.
- [ ] `agent_pay` rejects: over per-tx cap, over daily cap, payee not allowed, paused vault, wrong agent signer; each covered by a test that fails when its guard is removed.
- [ ] Daily cap resets after 24h (tested with a warped clock).
- [ ] Only the owner can change policy, pause, or withdraw (tested).
- [ ] Paid API serves data only after verifying the on-chain payment (payee, amount, mint, quote nonce); a payment for one quote cannot unlock another.
- [ ] Live demo URL works with Phantom on devnet; CI green.

## Out of scope (not doing)
- Mainnet deployment, real USDC, real money.
- Multiple agents per vault, multiple mints per vault, recurring subscriptions.
- Production key management for the agent (devnet keypair in env vars only).
- Real x402 facilitator integration (we implement a minimal 402 quote → pay → verify flow ourselves).

## Milestones
| Date (MYT) | Milestone | Done when |
| --- | --- | --- |
| 2026-11-27 night | Walking skeleton | Toolchain installed; empty program on devnet; repo public; CI runs |
| 2026-11-28 morning | Slice 1: program core | All instructions + rejection tests green; redeployed to devnet |
| 2026-11-28 afternoon | Slice 2: owner UI | Create / deposit / policy / pause / withdraw from the browser on devnet |
| 2026-11-28 21:00 | Slice 3: agent + paid API | Demo path works end to end before the feedback session |
| 2026-11-29 09:00 | Feature freeze | Only fixes, review, README, video after this |
| 2026-11-29 13:00 | Delivery | Everything below submitted |

## Deliverables
- [ ] Live demo URL (Vercel)
- [ ] Public GitHub repo with README + setup instructions + devnet Program ID
- [ ] Demo video under 3 minutes
- [ ] Screenshots for the submission form
- [ ] Submission form (name, one-liner, tracks, program address, hub: Malaysia, description, tech stack, links)

## Submission copy (draft)
- Name: LeashPay
- One-liner (≤120): On-chain spending guardrails for AI agents: give your agent a USDC budget it can't overspend.
- Partner tracks: Best App Overall, Best Agentic App, Best DeFi App
- Local hub: Malaysia · Built: during the hackathon · NoahAI: No

## Open questions
- Exact submission cutoff time (confirm on the submission page).
- Program test runner (LiteSVM vs bankrun) — decide after toolchain install.

## Demo / delivery script
1. Open the live URL, connect Phantom on devnet (wallet funded with devnet SOL and mock USDC).
2. Create vault: agent = demo agent address; per-tx 5 USDC, daily 20 USDC, allowed payee = paid-data API wallet. Deposit 100 USDC.
3. Agent console: "Get me the latest Solana DeFi report." → agent receives a 402 quote for 2 USDC → pays via vault → shows data + explorer link + receipt.
4. Agent console: "Send 50 USDC to <random address>." → transaction rejected on-chain (payee not allowed / over cap) → UI shows the program error and the failed transaction.
5. Owner pauses the vault → agent payment rejected → owner withdraws the remaining USDC.

### Recorded owner run (real Phantom, devnet, 2026-11-29)
Owner `6XXoxVfj5Mk7EAD8hTfHS3SmSAkmvhYH3DCEvghJeCp1`, vault `DQk55bbn6FtU1zGFbvhpDkp23pnVQvYArsBmizk9cR3g`. Steps 1, 2 and the owner half of 5 (agent payments come with slice 3). Signatures in the order the vault's transactions occurred (oldest first), matched to the UI steps by order; view each at `https://explorer.solana.com/tx/<signature>?cluster=devnet`:
1. create vault (agent `9jZkfsiM…`, 5 per payment, 20 per day, one payee): `4vnBN7zqLmcu91TdL9AGuVgVdMu6hPsZGRUPu1CUiRaFwQTYz9xrC9fg7svj9F8n9jnZBmSX1LWWURzZLfY3wbwK`
2. deposit 50: `31eorrEndbVSuwvf1cHTAfex3beKALFHj3qgMRbceVeg8sAHWHhPRRmmc2ezw1EcUNbjGFBDSNgANKn82xPUPWpj`
3. policy 6 / 20: `WAqCPNvZF82Lrjig5Q9otaMc4udtLbPk6J4AmZWSAy8BH2B56RDYN79zNbiaCcpQNjZMiTcLrNDZQ2Phj3CGxst`
4. policy back to 5 / 20: `BZrjPNg7F7Xs59SFHE8tsVkF42p3K4zB7ieJyvFWvD9mWEFXUhgo8LsdLhdv6NqWTurZtesAQnQKuKmw51xVAuo`
5. pause: `4MFPx3CGsnx16tQ3dSEf6GRHXDthN4gzLbQ754FeLa4yTAE8MsKQX4a2kiEzTCt1UdLw7T9WHni8EDLDhQiEWELn`
6. resume: `5fTRDAb4w64sg9tAkCrfp9sEQV3LmV8Z8QYeMwLRcNrvT8M66TVonW35QKAgivAwTJbLs7kEXb6cooKDE29zPuzC`
7. withdraw 10 (vault 50 → 40, wallet 50 → 60): `3zSz7BZdd7RH5NDiy1WwPxgYJB1xzMttxhC8uP8vEcfuzsYyy8t4FhTR4388fXGpt6sVztvSSct62Ug9pLEiDezL`

A second withdraw (12) was cancelled in Phantom: nothing was sent, the status bar showed "You rejected the request in your wallet."
