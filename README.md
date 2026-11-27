# LeashPay

On-chain spending guardrails for AI agents. LeashPay is a Solana program that holds USDC for an owner and lets an AI agent spend it only within limits the program enforces: a per-transaction cap, a daily cap, an allowlist of payees, and a pause switch. The agent never holds the owner's wallet, and a prompt-injected agent still cannot overspend.

> Status: work in progress for the Dev3pack Solana hackathon (devnet only, mock USDC).

## What works now
<!-- Every line here must point to working code. Updated with each milestone. -->
- Anchor workspace for the `leash_vault` program, built and deployed to Solana devnet (currently the starter program; the vault instructions land in the next milestone).
- LiteSVM program tests (`anchor test`) and a Next.js app skeleton with a `/api/health` endpoint, both run in CI on every push.

## Devnet deployment
| Item | Address |
| --- | --- |
| Program ID | [`HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg`](https://explorer.solana.com/address/HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg?cluster=devnet) |
| Mock USDC mint | TODO |

## Run it

### Prerequisites
Linux, macOS, or Windows with WSL (Ubuntu). Install the Solana toolchain with the official installer from [solana.com/docs/intro/installation](https://solana.com/docs/intro/installation):

```bash
curl --proto '=https' --tlsv1.2 -sSfL https://solana-install.solana.workers.dev | bash
```

Versions this repo is built and tested with (CI pins the same): Solana CLI 4.1.2, Anchor CLI 1.2.2, Node.js 24, pnpm 10.

### Program
```bash
anchor build          # compiles programs/leash_vault and writes the IDL to target/idl/
anchor test           # runs the LiteSVM tests in programs/leash_vault/tests (no validator needed)
```

Deploy your own copy to devnet:
```bash
solana config set --url devnet
solana airdrop 2      # or use https://faucet.solana.com if rate-limited
anchor keys sync      # writes your program keypair's ID into the source
anchor build
anchor deploy --provider.cluster devnet
```

### App
```bash
cd app
pnpm install
cp ../.env.example .env.local   # then fill in the values
pnpm dev                        # http://localhost:3000
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

## Configuration
Copy `.env.example` to `app/.env.local` and fill in the values. Never commit real keys.

## Known limitations
- Devnet only; uses a mock 6-decimal USDC mint.
- The agent keypair is a devnet key stored in server environment variables.
