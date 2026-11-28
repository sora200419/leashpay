#!/usr/bin/env bash
# Mint devnet mock USDC to a wallet (creates its token account if needed).
# Usage (repo root, WSL/Linux): bash scripts/mint-mock-usdc.sh <MINT> <WALLET_ADDRESS> <AMOUNT_USDC>
#   e.g. bash scripts/mint-mock-usdc.sh <mint> <phantom address> 500
# The Solana CLI wallet must be the mint authority. Devnet only.
set -euo pipefail

if [ $# -ne 3 ]; then echo "Usage: $0 <MINT> <WALLET_ADDRESS> <AMOUNT_USDC>" >&2; exit 2; fi
MINT=$1 WALLET=$2 AMOUNT=$3
if ! [[ "$AMOUNT" =~ ^[0-9]+(\.[0-9]{1,6})?$ ]]; then
  echo "Amount must be a plain number with at most 6 decimals (e.g. 500 or 12.5); got '$AMOUNT'" >&2; exit 2
fi

URL=$(solana config get | awk '/RPC URL/ {print $3}')
case "$URL" in
  *devnet*) ;;
  *) echo "Refusing: Solana CLI is not on devnet ($URL)" >&2; exit 1 ;;
esac

# spl-token-cli 5.x mints to a token account, so find (or create) the wallet's associated token account.
ATA=$(spl-token address --token "$MINT" --owner "$WALLET" --verbose --url devnet | awk '/Associated token address/ {print $4}')
if [ -z "$ATA" ]; then echo "Could not derive the token account for $WALLET" >&2; exit 1; fi
if ! spl-token account-info --address "$ATA" --url devnet >/dev/null 2>&1; then
  spl-token create-account "$MINT" --owner "$WALLET" --fee-payer "$HOME/.config/solana/id.json" --url devnet
fi
spl-token mint "$MINT" "$AMOUNT" "$ATA" --url devnet
echo "Minted $AMOUNT mock USDC to $WALLET (token account $ATA)"
