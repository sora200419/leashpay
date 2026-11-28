#!/usr/bin/env bash
# Create the devnet mock USDC mint (6 decimals). Mint authority = the Solana CLI wallet
# (~/.config/solana/id.json). Devnet only. Prints the mint address; record it in README,
# CLAUDE.md and app/.env.local (NEXT_PUBLIC_USDC_MINT).
# Usage (repo root, WSL/Linux): bash scripts/create-mock-usdc.sh
set -euo pipefail

URL=$(solana config get | awk '/RPC URL/ {print $3}')
case "$URL" in
  *devnet*) ;;
  *) echo "Refusing: Solana CLI is not on devnet ($URL). Run: solana config set --url devnet" >&2; exit 1 ;;
esac

OUT=$(spl-token create-token --decimals 6 --url devnet 2>&1) || { echo "create-token failed: $OUT" >&2; exit 1; }
MINT=$(echo "$OUT" | awk '/Creating token/ {print $3}')
if [ -z "$MINT" ]; then echo "Could not read the mint address from: $OUT" >&2; exit 1; fi
echo "Mock USDC mint (devnet): $MINT"
