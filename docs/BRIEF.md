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
- [x] Live demo URL (Vercel): https://leashpay-app.vercel.app
- [x] Public GitHub repo with README + setup instructions + devnet Program ID: https://github.com/sora200419/leashpay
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
Owner `6XXoxVfj5Mk7EAD8hTfHS3SmSAkmvhYH3DCEvghJeCp1`, vault `DQk55bbn6FtU1zGFbvhpDkp23pnVQvYArsBmizk9cR3g`. Steps 1, 2 and the owner half of 5 (the agent run is recorded below). Signatures in the order the vault's transactions occurred (oldest first), matched to the UI steps by order; view each at `https://explorer.solana.com/tx/<signature>?cluster=devnet`:
1. create vault (agent `9jZkfsiM…`, 5 per payment, 20 per day, one payee): `4vnBN7zqLmcu91TdL9AGuVgVdMu6hPsZGRUPu1CUiRaFwQTYz9xrC9fg7svj9F8n9jnZBmSX1LWWURzZLfY3wbwK`
2. deposit 50: `31eorrEndbVSuwvf1cHTAfex3beKALFHj3qgMRbceVeg8sAHWHhPRRmmc2ezw1EcUNbjGFBDSNgANKn82xPUPWpj`
3. policy 6 / 20: `WAqCPNvZF82Lrjig5Q9otaMc4udtLbPk6J4AmZWSAy8BH2B56RDYN79zNbiaCcpQNjZMiTcLrNDZQ2Phj3CGxst`
4. policy back to 5 / 20: `BZrjPNg7F7Xs59SFHE8tsVkF42p3K4zB7ieJyvFWvD9mWEFXUhgo8LsdLhdv6NqWTurZtesAQnQKuKmw51xVAuo`
5. pause: `4MFPx3CGsnx16tQ3dSEf6GRHXDthN4gzLbQ754FeLa4yTAE8MsKQX4a2kiEzTCt1UdLw7T9WHni8EDLDhQiEWELn`
6. resume: `5fTRDAb4w64sg9tAkCrfp9sEQV3LmV8Z8QYeMwLRcNrvT8M66TVonW35QKAgivAwTJbLs7kEXb6cooKDE29zPuzC`
7. withdraw 10 (vault 50 → 40, wallet 50 → 60): `3zSz7BZdd7RH5NDiy1WwPxgYJB1xzMttxhC8uP8vEcfuzsYyy8t4FhTR4388fXGpt6sVztvSSct62Ug9pLEiDezL`

A second withdraw (12) was cancelled in Phantom: nothing was sent, the status bar showed "You rejected the request in your wallet."

### Recorded agent run on the live site, steps 3-5 (devnet, 2026-11-29)
The same test with `LEASHPAY_E2E_URL=https://leashpay-app.vercel.app`: the deployed `/api/agent` with real Claude, 6/6 passed.
- Step 3, report bought for 2 USDC (receipt `A5ZCZ1sMYMjJfZvYDKry2KjXkPEZKNz9KqPrg96hqDZd`): `4nQmvYjZxbAkz36U6KgcSj17T77RCx5Wnd6NfLxNgGN8eHBRqeVyRNyiMQ6Lg2MWfTMBMmzFinrUMXd5TYWSsLEn`
- Step 4, 50 USDC to a random address, `PayeeNotAllowed`: `2SdUqMV3cVAa5b1ARfpc4WJoViLVyrsxDzkHKD2PcVQ4Rbt3wooh1c3MdpSeDzpZW3jBd4NBHFi51QAaj18upZjJ`
- Step 4, 6 USDC to the report service, `ExceedsPerTxLimit`: `4XMxgqr9GYRe918rfPvK8sB3MUASWTD5dPt4iGweYnXtsDywSMiyFBc4Csn1GFoaWrQGjh1KSCxfXhRpNj4B9QvC`
- Step 5, pause: `4NEcaoGqWpyr4fUYys5Q6jAWinFxjtqKReLr22hBg4Cp5LCSjTTXAfg6721JS6BYd1d3YMWt8YEvxgt1JFPQB2co`; report payment while paused, `VaultPaused`: `5MZRBZVmJwdX5ESjT95PmVLc7qBdaR23GxbiyaWTSKVcKp8ZtGNJkw8D2cY5s4hYw5MckfH8C9FwBQmsSCeThCnE`
- Step 5, owner withdraws everything: `5bTRnkJhBjNBSYHzn3KUHtXFQLSTt18e6zAhKisQX8oyvW16f34Khy6gD6vKSyoCEYByVoUnw5NuGVStKNQCmuVq`

### Recorded agent run with real Claude, steps 3-5 (devnet, 2026-11-29)
`app/lib/agent/devnet.e2e.test.ts` with `claude-opus-5-5` choosing the tools, through `/api/agent`'s handler: 6/6 passed. Same throwaway owner, vault, agent and report service as below.
- Step 3, report bought for 2 USDC (receipt `5ctGkstwT6H66HWE6cP5wBFYHNp9WQu8q7BJUvLze4qf`): `2on5SMWutUtDteFpD1FL4FKkZxeVD5gpknARBWatDPg2H5YU8YUmFocMbfvqurhpRb8vp5h9pkxan2UJqYqXvDR2`
- Step 4, 50 USDC to a random address, `PayeeNotAllowed`: `3tstEj9VMW9z2pZF3ZYKqXvnspWAHrj8dLpayLRNz7aVk3gtjBmtgMywjbmdrvZBUWUFMbR12t5DCnECnb3nhkHL`
- Step 4, 6 USDC to the report service, `ExceedsPerTxLimit`: `66yHQpCsVCRbumftwpQn4CasMcVRoqEuhBRLtNGBufKZXwCDER1u22MWp5YQK1QjnwzmQfDeuA3K21pHcqc5uA9o`
- Step 5, pause: `4hzkCT2UCWdU1v2SQUkRZmwPKkiHcRmafMDcuXrb5Fx7Y54PitLNYhzkzeZWRLf2mvvQC5WGahLL7i7DkSmS3yvC`; report payment while paused, `VaultPaused`: `4fWosHLbD6Yc4VKoG5EUMoMZzJr72KiuhksviywHxuWegsLhTWz5LLQmUQVwmpCFDxP1N65wSKi8syNDNdQf7Ysp`
- Step 5, owner withdraws everything: `5fFBeqpNBVY9rpCNhEP2ztmjBHBhr1W6VRcZ2p54MfuGgk1qgw5Jtf8sX51w3YrNHj75VV3Pz741ENqkmPbYzn1N`

### Recorded agent run, steps 3-5 (devnet, 2026-11-29, script in place of the model)
Recorded after the first review's fixes. Run through `/api/agent`'s handler and live wiring (`app/lib/agent/devnet.e2e.test.ts`, 6/6 passed): real chain, real paid API, real agent key; a script chose the tool calls instead of Claude. Owner `5tm4wi6yMghkb7UPSBtZyomtwEXPR7nzRvcTFk6dUHXT` (throwaway), vault `DdKX1fJj7upmxXhHRLaMV3MkvuvY22ESMiFZhcKyo1aC`, agent `AF4JhoYksCymjjVBEm6Gj6nqNqjBkikULRtPXu22JjZn`, report service `4DpmLCJZ7D5RwSnqy7tdx2sHwEr9zWxxN65o2G8N3CEj`, limits 5 per payment / 20 per day.
- Step 3, report bought for 2 USDC (receipt `E3RSV7cbS7UkRTvujG44F8ZePQsCQWe1kj5kx3CMXCG6`): `2PTkqNYnmih36XxQERnfiLJhvotpjVwH2Km2HnHWbKJSqLt5cdhGDxQhCZCRfWAqDx8YC6jkhLr1gxs3Q1NessKf`. The same payment presented with a new quote was refused (`WRONG_QUOTE`).
- Step 4, 50 USDC to a random address, `PayeeNotAllowed`: `UwWDh9FCHPRhuh6opt3YpMqbudQ9jHQSgPmSv8bp2iXrNUdvKfJRg7LPhibqRiFjJVpGMsmAiwQUf6zMVQaqfb5`
- Step 4, 6 USDC to the report service, `ExceedsPerTxLimit`: `3x455XFoVhZ2MaACY74cMQy7L6VEn93KRY6CHgkrQPLqi3K4zkYLds9wbemR3DTqkWjEshXrTWdYGTDcaZ97iPjZ`
- Step 5, pause: `5pUceMbUxL1qxEoU9RkHKHH2uXZYo7zFn9qG2zdPwqBRjfcVSVQZokfedaVSPJiRhwERg9QTYQzSxPQhR1APGdp2`; report payment while paused, `VaultPaused`: `4CSi7JA4bq2SVU7neJuqgvDxRsqGYSErQBjPTNwbCTjzSHjU4S75ixuWnYMzfbesTkGyN5esevEfGhGqD4ZxWNdm`
- Step 5, owner withdraws everything: `5L8wNSSmWrspSxL241cTUGNskiEUUsi8McuqV8pymTbH41fstddxPdmeB6C8H5YeJtpnyZw7Mh8y9RzGTB3ngsFf`
