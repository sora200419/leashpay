# LeashPay

On-chain spending guardrails for AI agents. LeashPay is a Solana program that holds USDC for an owner and lets an AI agent spend it only within limits the program enforces: a per-transaction cap, a daily cap, an allowlist of payees, and a pause switch. The agent never holds the owner's wallet, and a prompt-injected agent still cannot overspend.

> Live demo: **https://leashpay-app.vercel.app** · built for the Dev3pack Solana hackathon (devnet only, mock USDC).
>
> Demo video (2.5 min, English subtitles, no audio): [`docs/demo.mp4`](docs/demo.mp4). It shows the report purchase, the unknown-payee and over-limit rejections, pause/resume and withdraw; it does not show a payment attempt while paused.

## What works now
<!-- Every line here must point to working code. Updated with each milestone. -->
- **Vault program on devnet** (`programs/leash_vault`): an owner creates a vault for one agent, deposits a token, and sets a per-transaction cap, a daily cap and up to 5 allowed payees (`initialize_vault`, `deposit`, `set_policy`, `set_paused`, `withdraw`).
- **Agent payments enforced on-chain** (`agent_pay`): rejected when the vault is paused, the amount is zero, the payee is not allowlisted, or the per-transaction or daily cap would be exceeded. The daily window resets every 24 hours from vault creation. Each payment writes a receipt keyed by a 32-byte memo hash, so the same memo cannot be paid twice.
- **Tested**: 18 LiteSVM tests (`anchor test`, fixed clock). `bash scripts/mutation-check.sh` removes each of 24 guards and confirms a test fails; latest result in [`docs/MUTATION_REPORT.md`](docs/MUTATION_REPORT.md).
- **Owner dashboard** (`app/`, Next.js): connect a Solana wallet (Phantom via Wallet Standard) on devnet, create a vault (agent, per-payment and daily limits, up to 5 payees), deposit and withdraw mock USDC, edit the policy, pause or resume the agent, and see the vault balance, today's spend against the daily limit with the window reset time, and every agent payment (receipts) with Solana Explorer links. Each action is simulated before the wallet prompt, so a program rejection shows its reason without signing; forms check limits, payees and amounts first (`4,500` is rejected as ambiguous).
- **Paid API with HTTP 402** (`GET /api/report`): without payment it answers 402 with a signed quote (2 mock USDC, 10 minutes). It releases the report only after re-reading the payment on devnet: a successful `agent_pay` of this program whose memo hash is this quote's, with the right amount, token, receipt account and payee. This is our own minimal quote → pay → verify flow, not an x402 facilitator.
- **AI agent** (`POST /api/agent`, Claude tool use): it can fetch the report, pay a quote through the vault, or send a payment to an address you name. The program enforces the limits; a rejected payment is still sent, so the console shows the program's error name and the failed transaction. The vault owner signs one message per hour to use their own vault.
- **Agent console** in the dashboard: example prompts (one buys the report, two break the limits on purpose), the agent's steps, the 402 quote, payment results with explorer links, and a one-click "Use the demo agent" policy update. Payments appear in the activity feed.
- **Demo script on devnet**: buy the report, rejected unknown payee, rejected over-limit payment, rejected payment while paused, then withdraw, ran against the live site on 2026-11-29 with the real Claude model choosing the tools (signatures in [`docs/BRIEF.md`](docs/BRIEF.md)).
- **Owner path with a real wallet**: the dashboard was clicked through with Phantom on devnet on 2026-11-29 (create, deposit, policy, pause/resume, withdraw, wallet rejection).
- **App tests**: vitest tests for the chain helpers, forms, the paid API's rejections, the agent's tools, route limits and payment outcomes (`pnpm -C app test`). Devnet end-to-end tests are skipped unless their keypair variables are set (`lib/leashpay/devnet.e2e.test.ts`, `lib/agent/devnet.e2e.test.ts`). CI runs format, clippy, program tests and the app's typecheck, lint, tests and build on every push.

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

## Run the agent demo locally
```bash
bash scripts/setup-local-env.sh          # from the repo root; creates app/.env.local and devnet keypairs outside the repo
# put your Claude API key after ANTHROPIC_API_KEY= in app/.env.local
solana transfer -ud <agent public key printed above> 0.05 --allow-unfunded-recipient   # fees and receipt rent
pnpm -C app dev
```
In the dashboard: connect your devnet wallet, create or open your vault, deposit mock USDC, press **Use the demo agent**, then run the example prompts in the agent console.

Try the paid API by itself: `curl -i http://localhost:3000/api/report` answers `402 Payment Required` with a quote.

## Configuration
Server settings live in `app/.env.local` locally and in the hosting provider's environment variables when deployed. Never commit real keys.

| Variable | What it is |
| --- | --- |
| `NEXT_PUBLIC_SOLANA_RPC_URL`, `NEXT_PUBLIC_PROGRAM_ID`, `NEXT_PUBLIC_USDC_MINT` | Public devnet settings (see `.env.example`) |
| `AGENT_SECRET_KEY` | Devnet agent keypair as a JSON byte array. Server only |
| `PAID_API_PAYEE` | Wallet address the paid API is paid to |
| `QUOTE_HMAC_SECRET` | At least 32 random characters; signs quotes. Server only |
| `ANTHROPIC_API_KEY` | Claude API key. Server only |

## Known limitations
- Devnet only; uses a mock 6-decimal USDC mint. Minting test USDC needs the mint authority, so a visitor cannot get it by themselves.
- The agent keypair is a devnet key stored in server environment variables.
- The daily limit is a fixed 24 h window: an agent can spend up to twice the daily limit across a window boundary.
- A paid quote can be redeemed again until it expires; rate limits are per server instance. Details: [`docs/SECURITY.md`](docs/SECURITY.md).
