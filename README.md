# LeashPay

On-chain spending guardrails for AI agents. LeashPay is a Solana program that holds USDC for an owner and lets an AI agent spend it only within limits the program enforces: a per-transaction cap, a daily cap, an allowlist of payees, and a pause switch. The agent never holds the owner's wallet, and a prompt-injected agent still cannot overspend.

> Status: work in progress for the Dev3pack Solana hackathon (devnet only, mock USDC).

## What works now
<!-- Every line here must point to working code. Updated with each milestone. -->
- **Vault program on devnet** (`programs/leash_vault`): an owner creates a vault for one agent, deposits a token, and sets a per-transaction cap, a daily cap and up to 5 allowed payees (`initialize_vault`, `deposit`, `set_policy`, `set_paused`, `withdraw`).
- **Agent payments enforced on-chain** (`agent_pay`): rejected when the vault is paused, the amount is zero, the payee is not allowlisted, or the per-transaction or daily cap would be exceeded. The daily window resets every 24 hours from vault creation. Each payment writes a receipt keyed by a 32-byte memo hash, so the same memo cannot be paid twice.
- **Tested**: 18 LiteSVM tests (`anchor test`, fixed clock). `bash scripts/mutation-check.sh` removes each of 24 guards and confirms a test fails; latest result in [`docs/MUTATION_REPORT.md`](docs/MUTATION_REPORT.md).
- **Owner dashboard** (`app/`, Next.js): connect a Solana wallet (Phantom via Wallet Standard) on devnet, create a vault (agent, per-payment and daily limits, up to 5 payees), deposit and withdraw mock USDC, edit the policy, pause or resume the agent, and see the vault balance, today's spend against the daily limit with the window reset time, and every agent payment (receipts) with Solana Explorer links. Each action is simulated before the wallet prompt, so a program rejection shows its reason without signing; forms check limits, payees and amounts first (`4,500` is rejected as ambiguous).
- **App tests**: 72 vitest tests for the chain helpers, form validation, sending (including a transaction whose confirmation cannot be read), error mapping and view helpers (`pnpm -C app test`). The owner path (create, deposit, withdraw, policy, pause/resume, and rejections) also ran on devnet through the same sending code, signed by a script keypair: `lib/leashpay/devnet.e2e.test.ts`, skipped unless `LEASHPAY_E2E_OWNER_KEYPAIR` is set. CI runs format, clippy, program tests and the app's typecheck, lint, tests and build on every push.
- Not built yet: the AI agent and the paid API (next milestone). The owner dashboard was also clicked through with a real Phantom wallet on devnet on 2026-11-29 (create, deposit, policy, pause/resume, withdraw, wallet rejection); receipts are untested until the agent makes a payment.

## Devnet deployment
| Item | Address |
| --- | --- |
| Program ID | [`HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg`](https://explorer.solana.com/address/HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg?cluster=devnet) |
| Mock USDC mint (6 decimals) | [`55Lt4YCgPQDWDuP2SC2t1RaEMiX7dEZGf9m5mgcUFp4W`](https://explorer.solana.com/address/55Lt4YCgPQDWDuP2SC2t1RaEMiX7dEZGf9m5mgcUFp4W?cluster=devnet) |

Get test USDC into your devnet wallet (needs the mint authority, i.e. the deploy wallet): `bash scripts/mint-mock-usdc.sh 55Lt4YCgPQDWDuP2SC2t1RaEMiX7dEZGf9m5mgcUFp4W <your wallet address> 500`.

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
