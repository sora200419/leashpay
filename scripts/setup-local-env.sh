#!/usr/bin/env bash
# Creates app/.env.local for local runs of the agent demo. Devnet only.
# - Reuses (or generates) the agent and paid-API keypairs in ~/.config/leashpay, outside the repo.
# - Generates a random quote-signing secret.
# - Never prints a secret. Never touches an existing app/.env.local.
# Usage (repo root, WSL/Linux): bash scripts/setup-local-env.sh
# Afterwards put your Claude API key on the ANTHROPIC_API_KEY line of app/.env.local.
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=app/.env.local
if [ -e "$ENV_FILE" ]; then
  echo "$ENV_FILE already exists; not touching it. Add the missing lines by hand (see .env.example)." >&2
  exit 1
fi

umask 077
KEYS="$HOME/.config/leashpay"
mkdir -p "$KEYS"
for name in devnet-agent paid-api; do
  [ -f "$KEYS/$name.json" ] || solana-keygen new --silent --no-bip39-passphrase -o "$KEYS/$name.json" >/dev/null
done
AGENT=$(solana-keygen pubkey "$KEYS/devnet-agent.json")
PAYEE=$(solana-keygen pubkey "$KEYS/paid-api.json")

{
  grep -E '^(NEXT_PUBLIC_[A-Z_]+)=' .env.example
  printf 'AGENT_SECRET_KEY=%s\n' "$(tr -d '\n' < "$KEYS/devnet-agent.json")"
  printf 'PAID_API_PAYEE=%s\n' "$PAYEE"
  printf 'QUOTE_HMAC_SECRET=%s\n' "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  printf 'ANTHROPIC_API_KEY=\n'
} > "$ENV_FILE"

echo "Created $ENV_FILE (not committed: .env.* is ignored)."
echo "Agent public key (set it as your vault's agent; it needs ~0.05 devnet SOL): $AGENT"
echo "Paid API wallet  (add it to your vault's allowed payees):                    $PAYEE"
echo "Next: write your Claude API key after ANTHROPIC_API_KEY= in $ENV_FILE."
