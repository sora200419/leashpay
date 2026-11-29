# Security: LeashPay

<!-- Any change to a claim here must be made in README, demo script, UI text and code
     comments in the same change. Devnet only: no real funds. -->

## Assets to protect
- USDC in each vault (devnet mock USDC for the hackathon; the design must hold for real funds).
- The owner's authority over policy and withdrawals.
- The agent keypair (devnet only, in server env vars).
- The paid API's data (released only against a verified payment).
- Claude API quota (cost) on the public demo.

## Roles and permissions
| Role | Can read | Can change | Cannot |
| --- | --- | --- | --- |
| Anyone / chain observer | All vault, receipt and transaction data (public chain) | — | Move vault funds, change policy |
| Owner (vault creator's wallet) | Own vault | Policy, agent key, allowed payees, pause/unpause, deposit, withdraw | Bypass limits as the agent (they use withdraw instead) |
| Agent (registered agent key) | Own vault | Call `agent_pay` within limits, to allowed payees | Change policy, unpause, withdraw, pay over limits or to other payees |
| Paid-API server | Chain data | Issues signed quotes | Pull funds from any vault |
| Demo web visitor | Public pages; paid-API quotes (HTTP 402) | Their own vault via their own wallet; agent console (rate-limited) | Use the server's agent key on someone else's vault: `/api/agent` needs that vault owner's wallet signature, and the vault's `agent` must be the server agent key |

## Threats
| Threat | Where | Defence | Test |
| --- | --- | --- | --- |
| Agent overspends (per tx / per day) | `agent_pay` | On-chain checks with `checked_add`; daily window from `Clock` | Over per-tx, over daily, exactly-at-limit passes, day rollover (warped clock) |
| Agent pays an attacker address (prompt injection) | `agent_pay` | `allowed_payees` allowlist checked on-chain against the destination token account owner | Non-allowlisted payee rejected |
| Someone other than the agent calls `agent_pay` | `agent_pay` | `has_one = agent` + signer | Wrong signer rejected |
| Non-owner changes policy / withdraws | owner instructions | `has_one = owner` + signer | Non-owner rejected for each |
| Fake vault / token account substitution | all instructions | Vault: PDA seeds + bump. Vault token account: must be the vault's ATA (mint, owner = vault PDA, token program and ATA address checked). Payee token account: mint must equal the vault mint and its owner wallet must be allowlisted; it may be any token account of that wallet, not only its ATA. Owner token account (deposit source / withdraw destination): mint + owner = signer; any token account of the owner | `substituted_vault_token_account_is_rejected` (vault-owned non-ATA account, another vault's ATA), `payee_token_account_of_another_mint_is_rejected` |
| Vault creation blocked by a pre-created vault ATA (anyone can create an ATA or send tokens to the vault address) | `initialize_vault` | Vault token account uses `init_if_needed`; an existing account is still checked for mint, owner, token program and ATA address | `initialize_succeeds_when_vault_token_account_was_created_by_someone_else` |
| Integer overflow | limits, spent_today | `checked_*`, error on overflow; release profile also has `overflow-checks = true` | `daily_total_overflow_is_rejected_with_math_overflow` (u64::MAX limits) |
| A payment unlocks data for another quote, or a forged / changed / expired quote is used | paid API (`app/lib/paid-api/`) | Quote = HMAC-SHA256 over (resource, nonce, price, payee, mint, expiry), 10 min life; memo_hash = sha256(nonce). Server re-reads the transaction: success, top-level `agent_pay` of this program, memo_hash, amount, mint, receipt account = PDA(vault, memo_hash), and the Receipt account's payee. The `PaymentMade` event is not used (logs can be truncated) | `handler.test.ts`: wrong quote, each field tampered, other secret, expiry edge, wrong amount / payee / mint / program / instruction / receipt, failed tx, wrong data length or missing accounts; guards listed in `PLAN.md` proven by removal |
| The model (or a prompt injection) changes what a quote costs or who gets it | agent tools | `pay_quote` takes only a quote id; amount, payee and memo come from the signed quote the server holds. `send_payment` can name any payee and amount, and the program's limits decide | `tools.test.ts`: extra input fields refused, unknown quote id refused |
| The agent pays twice (retry, lost confirmation, loop) | agent tools, `agent/pay.ts` | One payment transaction per quote; at most 2 per run; after an unknown or thrown result, or a report payment whose report was not released, no further payment in that run; no payment late in a run, or once the server is told the browser left (tested in code only: whether Vercel passes a disconnect to the function is not checked, and the 2-payment cap applies either way); a sent payment ends as paid, rejected or unknown, never "try again". The program also refuses a second payment of the same memo | `tools.test.ts`, `pay.test.ts`; real devnet log of a repeated memo |
| A report is paid for but never arrives | agent run, console | The signature and the proof of payment are streamed before the transaction is sent; the console offers "Get the report with this payment", which redeems it without paying. The proof lives in the open page only, one at a time, and only until the quote expires (10 minutes): reloading or a second undelivered payment loses it, and a new run then buys a new quote | `tools.test.ts` (redeems the streamed proof), `console.test.ts` |
| A fallback model takes over mid-answer and a declined tool call runs | `agent/loop.ts` | Tool calls and thinking before the final `fallback` block are neither run nor sent back | `handler.test.ts` |
| Someone makes the demo agent spend from another person's vault | `/api/agent` | The vault owner signs a message (valid at most ~1 hour); the server verifies the ed25519 signature before anything is read or sent | `handler.test.ts`: wrong signer, expired, too long-lived, changed owner / expiry |
| Agent key leak | server env | Devnet only; owner can pause or replace the agent key with `set_policy`; the key signs only `agent_pay` (plus creating the payee's token account) in our code, is never logged or sent to the browser | Program test: pause blocks payments; `pay.test.ts`: instruction list and single signer |
| Claude / RPC abuse of the public demo | `/api/agent` | Per-IP limit (8 per minute) and a cap across all callers (40 runs per 10 minutes), 4 KB body, 500-character prompt, at most 6 model calls, 2 payments and a time budget per run | `handler.test.ts`: 429 with Retry-After, 413, step and time limits |
| Secrets in logs or error responses | all routes | Fixed error messages in responses; logs get only the error's name and first line; missing settings are named, never their values | Tests check bodies and logs carry no key material |
| Server-side request forgery via the agent's API call | agent route | The agent calls the paid API's handler in-process; no URL is built from request headers | — (by construction) |

## Known properties and limits
- **Up to 2× the daily limit across a window boundary.** The program's daily window is a fixed 24 h period aligned to the vault's creation, not a sliding window. An agent can spend the full `daily_limit` just before a boundary and again just after it. Set the daily limit with this in mind; pause stops it at once.
- **Quotes are redeemable until they expire.** The paid API is stateless: whoever holds a quote and its payment signature can fetch that report again until the quote expires (10 minutes). A different quote is never unlocked. Quotes are not bound to one vault.
- **The console signature is not bound to a website.** Anyone who obtains a signed console message can use it until it expires, within the vault's limits and allowed payees. Wallets do not tie signed messages to an origin.
- **Rate limits are in memory, per server instance.** On Vercel each instance counts separately and a restart clears them, so they slow abuse rather than enforce an exact quota. The client address comes from `x-vercel-forwarded-for` on Vercel. Checked on the live site (2026-11-29): requests with a different forged `x-vercel-forwarded-for`, `x-real-ip` and `x-forwarded-for` each time still hit the limit, so forging them does not get a new bucket. Not yet confirmed from the logs that the value is the caller's own address. Elsewhere all callers share one bucket.
- **The agent pays fees and rent, and an owner can drain them.** A rejected payment is still sent so the rejection is public, which costs a fee. The agent also pays the receipt rent and creates a payee token account if missing: an owner who allows their own wallet can close that account, keep the rent and repeat. Rate limits slow this; only the agent's devnet SOL is at risk.
- **The paid API has no rate limit of its own.** Quotes are free; checking a made-up payment signature with a real quote costs a few RPC reads.

## Privacy claims, per party
| Party | Already knows | Can infer from public data | Our claim |
| --- | --- | --- | --- |
| Our server | Agent key, quotes it issued, prompts sent to the agent console, the owner address and signature of each console request | Which vault paid for which quote | We store no user accounts and keep no database; prompts are sent to the Claude API to run the agent |
| Chain observers | Everything on-chain | Owner ↔ agent ↔ payees links, amounts, times | None: all vault activity is public on Solana |
| Anthropic (Claude API) | Prompts and tool results we send | — | Agent console text is processed by Claude |

## External services
| Service / SDK | Version | Network | Timeout | Rate limit | On failure |
| --- | --- | --- | --- | --- | --- |
| Solana RPC (`@solana/web3.js`) | 1.99.0 | devnet (`NEXT_PUBLIC_SOLANA_RPC_URL`, default `api.devnet.solana.com`) | 15 s per request (`CONNECTION_CONFIG` in `app/lib/leashpay/config.ts`) | Public RPC is rate-limited; web3.js itself retries HTTP 429 up to 4 times with doubling backoff (from 500 ms), so a rate-limited read can take several seconds | Owner UI shows "RPC did not answer" with Try again. Our own retries: the post-create vault read (3 tries) and one signature-status lookup when confirmation fails or takes longer than 90 s (then "outcome unknown" with the explorer link, never "try again") |
| Anchor client (`@anchor-lang/core`) | 1.2.2 | — | via the RPC connection | — | Errors mapped by `describeError` |
| Claude API (`@anthropic-ai/sdk`, model `claude-opus-5-5`, server-side refusal fallback on) | 1.14.0 | Anthropic API | 30 s per request, 1 retry; no new call after 80 s of a run | Per-IP and global limits on our route | The agent console shows a fixed message (key rejected / rate limited / no answer) |
| Agent payment confirmation | `@solana/web3.js` 1.99.0 | devnet | 45 s, then one status lookup, else "outcome unknown" | At most 2 payment transactions per run | Console shows the explorer link and says not to pay again |
| Wallet adapter (Phantom via Wallet Standard) | `@solana/wallet-adapter-react` 0.15.40, `-react-ui` 0.9.40 | devnet | user-driven | — | Show wallet error message; every transaction is simulated before the wallet prompt |
| Vercel | — | — | Function max duration | — | Redeploy previous build |
