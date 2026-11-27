# LeashPay

On-chain spending guardrails for AI agents. LeashPay is a Solana program that holds USDC for an owner and lets an AI agent spend it only within limits the program enforces: a per-transaction cap, a daily cap, an allowlist of payees, and a pause switch. The agent never holds the owner's wallet, and a prompt-injected agent still cannot overspend.

> Status: work in progress for the Dev3pack Solana hackathon (devnet only, mock USDC).

## What works now
<!-- Every line here must point to working code. Updated with each milestone. -->
- Nothing yet: walking skeleton in progress.

## Devnet deployment
| Item | Address |
| --- | --- |
| Program ID | TODO |
| Mock USDC mint | TODO |

## Run it
TODO: setup instructions (WSL/Linux toolchain, `anchor build`, `anchor test`, app dev server).

## Configuration
Copy `.env.example` to `app/.env.local` and fill in the values.

## Known limitations
- Devnet only; uses a mock 6-decimal USDC mint.
- The agent keypair is a devnet key stored in server environment variables.
