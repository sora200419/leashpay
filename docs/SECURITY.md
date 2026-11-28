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
| Demo web visitor | Public pages | Their own vault via their own wallet; agent console (rate-limited) | Use the server's agent key on someone else's vault (vault's `agent` must equal the server agent key) |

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
| Payment replay to unlock paid data twice / for another quote | paid API | Quote = HMAC-signed (nonce, price, payee, expiry); receipt PDA seeded by hash(nonce) so one nonce is paid once; server re-reads the tx from chain and checks program, payee, amount, mint, memo_hash | Same tx for different quote rejected; expired quote rejected; forged quote rejected |
| Client-supplied amount / payee trusted | agent route, paid API | Server derives everything from the signed quote and chain state | Tampered request rejected |
| Agent key leak | server env | Devnet only; owner can pause or replace the agent key with `set_policy`; key never logged or sent to the browser | Pause blocks payments |
| Claude / RPC abuse of the public demo | `/api/agent` | Per-IP rate limit, max tool-call steps per request, request size limit | Rate limit returns 429 |
| Secrets in logs or error responses | all routes | Sanitise third-party errors (name + first line) | Error path test checks no key material in body |

## Privacy claims, per party
| Party | Already knows | Can infer from public data | Our claim |
| --- | --- | --- | --- |
| Our server | Agent key, quotes it issued, prompts sent to the agent console | Which vault paid for which quote | We store no user accounts; prompts are sent to the Claude API to run the agent |
| Chain observers | Everything on-chain | Owner ↔ agent ↔ payees links, amounts, times | None: all vault activity is public on Solana |
| Anthropic (Claude API) | Prompts and tool results we send | — | Agent console text is processed by Claude |

## External services
| Service / SDK | Version | Network | Timeout | Rate limit | On failure |
| --- | --- | --- | --- | --- | --- |
| Solana RPC (`@solana/web3.js`) | 1.99.0 | devnet (`NEXT_PUBLIC_SOLANA_RPC_URL`, default `api.devnet.solana.com`) | 15 s per request (`CONNECTION_CONFIG` in `app/lib/leashpay/config.ts`) | Public RPC is rate-limited; web3.js itself retries HTTP 429 up to 4 times with doubling backoff (from 500 ms), so a rate-limited read can take several seconds | Owner UI shows "RPC did not answer" with Try again. Our own retries: the post-create vault read (3 tries) and one signature-status lookup when confirmation fails or takes longer than 90 s (then "outcome unknown" with the explorer link, never "try again") |
| Anchor client (`@anchor-lang/core`) | 1.2.2 | — | via the RPC connection | — | Errors mapped by `describeError` |
| Claude API (Anthropic SDK) | TODO | — | 60 s | Per-IP limit on our route | Agent console shows a sanitised error |
| Wallet adapter (Phantom via Wallet Standard) | `@solana/wallet-adapter-react` 0.15.40, `-react-ui` 0.9.40 | devnet | user-driven | — | Show wallet error message; every transaction is simulated before the wallet prompt |
| Vercel | — | — | Function max duration | — | Redeploy previous build |
