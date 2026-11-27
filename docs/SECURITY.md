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
| Fake vault / token account substitution | all instructions | PDA seeds + bump; token accounts constrained to vault mint and owner (ATA constraints) | Wrong mint / wrong token account rejected |
| Integer overflow | limits, spent_today | `checked_*`, error on overflow | u64 max edge |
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
| Solana RPC | TODO | devnet (`api.devnet.solana.com` or Helius devnet) | 15 s | Public RPC is rate-limited | Show "RPC unavailable, retry"; retries with backoff for reads only |
| Anchor / @coral-xyz/anchor | TODO | — | — | — | — |
| Claude API (Anthropic SDK) | TODO | — | 60 s | Per-IP limit on our route | Agent console shows a sanitised error |
| Phantom wallet adapter | TODO | devnet | user-driven | — | Show wallet error message |
| Vercel | — | — | Function max duration | — | Redeploy previous build |
