# Design: LeashPay

<!-- Direction, tokens, screen list and mockup links only. Once components exist, the code is the source of truth. -->

## Direction
Calm control panel for money you hand to a machine: dark, precise, trustworthy, with one bright accent for "allowed" and a clear red for "blocked". References: Linear (density, typography), Phantom (wallet feel), Stripe dashboard (money formatting).

## Mockups
- TODO: core screens via the `frontend-design` skill before slice 2.

## Tokens (TODO: finalise in slice 2)
| Token | Light | Dark |
| --- | --- | --- |
| Background | TODO | TODO |
| Text | TODO | TODO |
| Accent (allowed) | TODO | TODO |
| Danger (blocked) | TODO | TODO |

- Font: TODO
- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32
- Radius: TODO

## Screens (core path first)
| Screen | Step in core path | Loading | Empty | Error |
| --- | --- | --- | --- | --- |
| Connect / landing | 1 | Wallet connecting | Not connected: explain + connect button | Wallet missing or wrong network |
| Vault dashboard (owner) | 1, 2, 5 | Reading vault | No vault yet: create form | RPC error, transaction failed (program error name) |
| Policy editor | 2 | Saving tx | — | Validation (per-tx > daily), tx failed |
| Agent console | 3, 4 | Agent thinking / paying | Example prompts | Payment rejected (reason + explorer link), rate limited |
| Activity feed | 3, 4, 5 | Loading receipts | No payments yet | RPC error |

## Baseline
- Works at phone width (375px) without horizontal scroll.
- Keyboard reachable, visible focus, text contrast at least 4.5:1.
- Every form: inline validation, disabled submit while sending, error message the user can act on.
- Token amounts always shown with the symbol and 2–6 decimals; every transaction links to Solana Explorer (devnet).
