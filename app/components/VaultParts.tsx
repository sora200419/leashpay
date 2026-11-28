"use client";

// Presentational pieces of the owner dashboard: no chain access, no state beyond their props.
import type { PublicKey } from "@solana/web3.js";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { formatUsdc } from "@/lib/leashpay/amounts";
import type { ReceiptView } from "@/lib/leashpay/client";
import { explorerAddressUrl, explorerTxUrl } from "@/lib/leashpay/config";
import { formatCountdown, formatTimestamp, leashMeter, shortAddress } from "@/lib/leashpay/view";

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";
const BUTTON_KIND = {
  primary: "bg-allowed text-on-allowed hover:brightness-110",
  secondary: "border border-line bg-surface text-text hover:bg-raised",
  danger: "border border-danger/60 bg-surface text-danger hover:bg-danger-soft",
  quiet: "px-2 py-1 font-medium text-muted hover:text-text",
} as const;

export function Button({
  kind = "secondary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof BUTTON_KIND }) {
  return <button type="button" {...props} className={`${BUTTON_BASE} ${BUTTON_KIND[kind]} ${className}`} />;
}

export function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-[10px] border border-line bg-surface p-5 sm:p-6" aria-label={title}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Address({ value, chars = 4 }: { value: PublicKey | string; chars?: number }) {
  return (
    <a
      href={explorerAddressUrl(value)}
      target="_blank"
      rel="noreferrer"
      title={value.toString()}
      className="font-mono text-[13px] text-text underline decoration-line underline-offset-4 hover:decoration-text"
    >
      {shortAddress(value, chars)}
    </a>
  );
}

export function Usdc({ amount, className = "" }: { amount: bigint; className?: string }) {
  return (
    <span className={`tabular-nums ${className}`}>
      {formatUsdc(amount)} <span className="text-muted">USDC</span>
    </span>
  );
}

/**
 * Today's budget as one track: the spent part, then the largest payment the agent may make next
 * (min of per-payment limit and what is left), then the rest of the daily limit.
 */
export function LeashMeterView({
  spent,
  dailyLimit,
  perTxLimit,
  paused,
  resetsInSec,
}: {
  spent: bigint;
  dailyLimit: bigint;
  perTxLimit: bigint;
  paused: boolean;
  /** Seconds until the daily window resets; `null` while the clock is not known yet. */
  resetsInSec: number | null;
}) {
  const m = leashMeter(spent, dailyLimit, perTxLimit);
  const status = paused
    ? "Paused: the agent cannot pay anyone until you resume it."
    : m.remaining === BigInt(0)
      ? "Daily limit reached: the agent cannot pay again until the window resets."
      : null;

  return (
    <div>
      <p className="text-[15px]">
        <Usdc amount={spent} className="text-2xl font-semibold" /> spent today of{" "}
        <Usdc amount={dailyLimit} />
      </p>
      <div
        className="relative mt-4 flex h-3 overflow-hidden rounded-full bg-raised"
        role="img"
        aria-label={`${formatUsdc(spent)} of ${formatUsdc(dailyLimit)} USDC spent today; next payment up to ${formatUsdc(m.nextMax)} USDC`}
      >
        <div className="h-full bg-muted" style={{ width: `${m.spentPct}%` }} />
        <div
          className={`h-full ${paused ? "leash-paused" : "bg-allowed"}`}
          style={{ width: `${m.nextPct}%` }}
        />
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-x-4 text-sm">
        <div>
          <dt className="text-xs text-muted">Next payment up to</dt>
          <dd className="mt-0.5">
            <Usdc amount={paused ? BigInt(0) : m.nextMax} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Left today</dt>
          <dd className="mt-0.5">
            <Usdc amount={m.remaining} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Resets in</dt>
          <dd className="mt-0.5">{resetsInSec === null ? "…" : formatCountdown(resetsInSec)}</dd>
        </div>
      </dl>
      {status && (
        <p className={`mt-3 text-sm font-medium ${paused ? "text-warn" : "text-danger"}`}>{status}</p>
      )}
    </div>
  );
}

export function PausedBadge({ paused }: { paused: boolean }) {
  return paused ? (
    <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-semibold text-warn">Paused</span>
  ) : (
    <span className="rounded-full bg-allowed-soft px-2.5 py-0.5 text-xs font-semibold text-allowed">Active</span>
  );
}

export function PolicySummary({
  agent,
  perTxLimit,
  dailyLimit,
  payees,
}: {
  agent: PublicKey;
  perTxLimit: bigint;
  dailyLimit: bigint;
  payees: PublicKey[];
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-sm">
      <dt className="text-muted">Agent</dt>
      <dd>
        <Address value={agent} />
      </dd>
      <dt className="text-muted">Per payment</dt>
      <dd>
        <Usdc amount={perTxLimit} />
      </dd>
      <dt className="text-muted">Per day</dt>
      <dd>
        <Usdc amount={dailyLimit} />
      </dd>
      <dt className="text-muted">Payees</dt>
      <dd>
        {payees.length === 0 ? (
          <span className="text-warn">None yet, so the agent cannot pay anyone.</span>
        ) : (
          <ul className="space-y-1">
            {payees.map((p) => (
              <li key={p.toBase58()}>
                <Address value={p} />
              </li>
            ))}
          </ul>
        )}
      </dd>
    </dl>
  );
}

export function ActivityFeed({ receipts }: { receipts: ReceiptView[] }) {
  if (receipts.length === 0) {
    return (
      <p className="text-sm text-muted">
        No payments yet. Each payment your agent makes from this vault shows up here, with a link to its
        receipt on Solana Explorer.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line">
      {receipts.map((r) => (
        <li
          key={r.address.toBase58()}
          className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-1 py-3 sm:grid-cols-[1fr_auto_auto]"
        >
          <span className="text-sm">
            <span className="text-muted">Paid </span>
            <Address value={r.payee} />
          </span>
          <Usdc amount={r.amount} className="text-right text-sm font-semibold" />
          <span className="col-span-2 flex items-baseline justify-between gap-3 text-xs text-muted sm:col-span-1 sm:justify-end">
            <time dateTime={new Date(r.paidAt * 1000).toISOString()}>{formatTimestamp(r.paidAt)}</time>
            <a
              href={explorerAddressUrl(r.address)}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-text underline decoration-line underline-offset-4 hover:decoration-text"
            >
              Receipt
            </a>
          </span>
        </li>
      ))}
    </ul>
  );
}

export type Notice =
  | { kind: "pending"; text: string }
  | { kind: "success"; text: string; signature: string }
  | { kind: "error"; text: string; signature?: string };

/** One status line for every transaction, fixed to the bottom of the screen so it is seen wherever you are. */
export function StatusBar({ notice, onDismiss }: { notice: Notice | null; onDismiss: () => void }) {
  const tone =
    notice?.kind === "error"
      ? "border-danger/60 bg-danger-soft"
      : notice?.kind === "success"
        ? "border-allowed/60 bg-allowed-soft"
        : "border-line bg-raised";
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex justify-center p-4">
      <div role="status" aria-live="polite" className="w-full max-w-xl">
        {notice && (
          <div className={`pointer-events-auto flex items-start gap-3 rounded-[10px] border p-4 shadow-lg ${tone}`}>
            <p className="flex-1 text-sm">
              <span className={notice.kind === "error" ? "font-semibold text-danger" : "font-semibold"}>
                {notice.text}
              </span>
              {"signature" in notice && notice.signature && (
                <>
                  {" "}
                  <a
                    href={explorerTxUrl(notice.signature)}
                    target="_blank"
                    rel="noreferrer"
                    className="whitespace-nowrap underline underline-offset-4"
                  >
                    View on Solana Explorer
                  </a>
                </>
              )}
            </p>
            {notice.kind !== "pending" && (
              <Button kind="quiet" onClick={onDismiss} aria-label="Dismiss message">
                Close
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
