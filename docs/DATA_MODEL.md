# Data model: LeashPay

<!-- Entities, relationships, ownership and invariants. Attributes live in the program source
     (`programs/leash_vault/src/state.rs`) once it exists; that file is the source of truth. -->

Schema file: `programs/leash_vault/src/state.rs` (source of truth for account fields). There is no off-chain database.

## Entities
| Entity | What it is | Owned by |
| --- | --- | --- |
| Vault (PDA, seeds `["vault", owner]`) | One agent budget: owner, agent key, mint, limits, allowed payees, today's spend, paused flag | Owner wallet |
| Vault token account (ATA of the Vault PDA, created `init_if_needed` in `initialize_vault`) | Holds the vault's USDC; only the Vault PDA can sign transfers out | Vault PDA |
| Receipt (PDA, seeds `["receipt", vault, memo_hash]`) | One payment by the agent: payee, amount, memo_hash (hash of the paid-API quote nonce / agent reasoning), timestamp | Vault |
| Payment quote (off-chain, stateless) | HTTP 402 response from the paid API: price, payee, mint, nonce, expiry, HMAC signature | Paid API server |

## Relationships
```mermaid
erDiagram
  OWNER ||--o| VAULT : creates
  VAULT ||--|| VAULT_TOKEN_ACCOUNT : controls
  VAULT ||--o{ RECEIPT : records
  QUOTE ||--o| RECEIPT : "paid by (memo_hash = hash(nonce))"
```

## Invariants (rules that must never break)
- Only the vault's registered agent can call `agent_pay`; only the owner can call `deposit`, `set_policy`, `set_paused`, `withdraw`.
- `agent_pay` never succeeds when: vault paused · payee not in `allowed_payees` · amount = 0 · amount > per_tx_limit · spent_today + amount > daily_limit.
- `spent_today` resets to 0 when the current Clock timestamp is ≥ `day_start + 86_400`; `day_start` then moves forward.
- Vault token account balance only decreases through `agent_pay` (to an allowed payee) or `withdraw` (to the owner).
- One receipt per (vault, memo_hash): the same quote nonce can be paid at most once (account already exists → transaction fails).
- `per_tx_limit ≤ daily_limit`; the vault's mint never changes after creation.

## Ownership and access
See the role and permission table in `docs/SECURITY.md`.

## Conventions
- [x] Amounts: `u64` minor units (USDC 6 decimals); TS side uses `bigint` / decimal strings, never `number` for token amounts.
- [x] Time: Unix seconds (`i64`) from the `Clock` sysvar, UTC.
- [x] PDAs store their bump; seeds are fixed strings + pubkeys as above.
- [x] On-chain references (program ID, mint, tx signatures) are stored together with the network (devnet).
- [x] Accounts are closed only by the owner (rent returned to owner); receipts are never closed during the hackathon.
