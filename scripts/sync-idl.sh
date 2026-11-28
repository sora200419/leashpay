#!/usr/bin/env bash
# Copy the program IDL and its TypeScript type from `anchor build` output into the app.
#   bash scripts/sync-idl.sh          copy (run after every program change + anchor build)
#   bash scripts/sync-idl.sh --check  exit 1 if the app copies differ from target/ (used in CI)
set -euo pipefail
cd "$(dirname "$0")/.."

SRC_IDL=target/idl/leash_vault.json
SRC_TYPES=target/types/leash_vault.ts
DEST=app/lib/leashpay

for f in "$SRC_IDL" "$SRC_TYPES"; do
  [ -f "$f" ] || { echo "Missing $f: run anchor build first" >&2; exit 1; }
done

if [ "${1:-}" = "--check" ]; then
  status=0
  cmp -s "$SRC_IDL" "$DEST/leash_vault.json" || { echo "app IDL is out of date: run bash scripts/sync-idl.sh" >&2; status=1; }
  cmp -s "$SRC_TYPES" "$DEST/leash_vault.ts" || { echo "app IDL types are out of date: run bash scripts/sync-idl.sh" >&2; status=1; }
  [ $status -eq 0 ] && echo "app IDL matches target/"
  exit $status
fi

mkdir -p "$DEST"
cp "$SRC_IDL" "$DEST/leash_vault.json"
cp "$SRC_TYPES" "$DEST/leash_vault.ts"
echo "Copied IDL and types to $DEST/"
