# Design: LeashPay

<!-- Direction, tokens, screen list and mockup links only. Once components exist, the code is the source of truth. -->

## Direction
Calm control panel for money you hand to a machine: dark, precise, trustworthy, with one bright accent for "allowed" and a clear red for "blocked". References: Linear (density, typography), Phantom (wallet feel), Stripe dashboard (money formatting).

## Mockups
- No separate mockup: the slice 2 owner dashboard (`app/components/Dashboard.tsx`) was designed in code with the `frontend-design` skill and checked in the browser on 2026-11-28 (landing, wallet modal, create form with inline errors, transaction error, 375px, light and dark). Run `pnpm -C app dev` to see it.
- Signature element: the **leash meter** (`LeashMeterView`): one track for today's daily limit showing what is spent, the largest payment the agent can make next (min of per-payment limit and what is left; hatched amber when paused), and when the window resets. The landing page shows it with example numbers; everything around it stays quiet.

## Tokens
Defined once as CSS variables in `app/app/globals.css` and mapped to Tailwind colours (`bg-surface`, `text-muted`, `bg-allowed`…). Dark is the primary look; light follows the system setting.

| Token | Light | Dark |
| --- | --- | --- |
| Background (`--bg`) | `#f3f5f7` | `#0f1720` (blue-slate, not tinted black) |
| Surface / raised | `#ffffff` / `#e6ebf0` | `#17212c` / `#1f2b38` |
| Line | `#d5dce3` | `#2a3744` |
| Text / muted | `#0f1720` / `#4f5e6d` | `#e8eef3` / `#9babba` |
| Accent (allowed) | `#0b7a4e` with `#ffffff` text | `#6fe3b0` (jade) with `#062a1c` text |
| Danger (blocked) | `#c2362b` | `#ff7a6e` |
| Warning (paused) | `#855d00` | `#f2c14e` |
| Focus ring | `#2f6feb` | `#8ab4ff` |

- Font: IBM Plex Sans (400/500/600) with tabular figures for every amount; IBM Plex Mono only for base58 addresses, where telling `l`/`1`/`I` apart matters.
- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32
- Radius: 10px panels and the status bar, 6px inputs and buttons, full pill for badges.
- Status: one fixed status bar at the bottom (`role="status"`) for every transaction: pending, success with a Solana Explorer link, or the mapped error.

## Screens (core path first)
| Screen | Step in core path | Loading | Empty | Error |
| --- | --- | --- | --- | --- |
| Connect / landing | 1 | Wallet connecting | Not connected: explain + connect button | Wallet missing or wrong network |
| Vault dashboard (owner) | 1, 2, 5 | Reading vault | No vault yet: create form | RPC error, transaction failed (program error name) |
| Policy editor | 2 | Saving tx | — | Validation (per-tx > daily), tx failed |
| Agent console (a panel of the vault dashboard, `app/components/AgentConsole.tsx`) | 3, 4 | Checking the demo agent; agent thinking / paying | Example prompts; "Use the demo agent" when the vault is not set up for it | Payment rejected (error name, reason, failed-transaction link), outcome unknown (link, do not retry), rate limited, not configured |
| Activity feed | 3, 4, 5 | Loading receipts | No payments yet | RPC error |

## Baseline
- Works at phone width (375px) without horizontal scroll.
- Keyboard reachable, visible focus, text contrast at least 4.5:1.
- Every form: inline validation, disabled submit while sending, error message the user can act on.
- Token amounts always shown with the symbol and 2–6 decimals; every transaction links to Solana Explorer (devnet).
