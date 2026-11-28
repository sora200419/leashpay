"use client";

// The owner's forms. Each validates inline before anything reaches the wallet; `onSubmit` returns
// true when the transaction confirmed, so the form can reset.
import type { PublicKey } from "@solana/web3.js";
import { type FormEvent, type ReactNode, useId, useState } from "react";

import { formatUsdc } from "@/lib/leashpay/amounts";
import type { PolicyInput } from "@/lib/leashpay/client";
import {
  type FormErrors,
  MAX_PAYEES,
  type PolicyFormValues,
  validateAmount,
  validatePolicyForm,
} from "@/lib/leashpay/forms";

import { Button } from "./VaultParts";

const INPUT =
  "w-full rounded-md border bg-bg px-3 py-2 text-[15px] text-text placeholder:text-muted disabled:opacity-60";

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (props: { id: string; "aria-invalid": boolean; "aria-describedby"?: string; className: string }) => ReactNode;
}) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {children({
        id,
        "aria-invalid": Boolean(error),
        "aria-describedby": describedBy,
        className: `${INPUT} ${error ? "border-danger" : "border-line"}`,
      })}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

const EMPTY_POLICY: PolicyFormValues = { agent: "", perTxLimit: "", dailyLimit: "", payees: [""] };

export function PolicyForm({
  owner,
  initial,
  submitLabel,
  busyLabel,
  busy,
  disabled,
  onSubmit,
  onCancel,
}: {
  owner: PublicKey;
  initial?: PolicyFormValues;
  submitLabel: string;
  busyLabel: string;
  /** This form's transaction is being sent. */
  busy: boolean;
  /** Another transaction is being sent. */
  disabled: boolean;
  onSubmit: (policy: PolicyInput) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState<PolicyFormValues>(() =>
    initial ? { ...initial, payees: initial.payees.length ? initial.payees : [""] } : EMPTY_POLICY,
  );
  const [errors, setErrors] = useState<FormErrors>({});
  const locked = busy || disabled;

  const set = (field: "agent" | "perTxLimit" | "dailyLimit") => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));
  const setPayee = (i: number, text: string) =>
    setValues((v) => ({ ...v, payees: v.payees.map((p, j) => (j === i ? text : p)) }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locked) return;
    const result = validatePolicyForm(values, owner);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    await onSubmit(result.value);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Field
        label="Agent address"
        hint="The public key your AI agent signs with. Only this key can spend from the vault."
        error={errors.agent}
      >
        {(p) => (
          <input
            {...p}
            value={values.agent}
            onChange={set("agent")}
            disabled={locked}
            autoComplete="off"
            spellCheck={false}
            placeholder="Agent public key"
            className={`${p.className} font-mono text-[13px]`}
          />
        )}
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Limit per payment (USDC)" error={errors.perTxLimit}>
          {(p) => (
            <input
              {...p}
              value={values.perTxLimit}
              onChange={set("perTxLimit")}
              disabled={locked}
              inputMode="decimal"
              autoComplete="off"
              placeholder="5"
            />
          )}
        </Field>
        <Field label="Limit per day (USDC)" error={errors.dailyLimit}>
          {(p) => (
            <input
              {...p}
              value={values.dailyLimit}
              onChange={set("dailyLimit")}
              disabled={locked}
              inputMode="decimal"
              autoComplete="off"
              placeholder="20"
            />
          )}
        </Field>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Allowed payees</legend>
        <p className="text-xs text-muted">
          The agent can pay only these addresses, up to {MAX_PAYEES}. Leave empty to block every payment.
        </p>
        {values.payees.map((payee, i) => (
          <div key={i} className="flex items-start gap-2">
            <div className="flex-1">
              <Field label={`Payee ${i + 1}`} error={errors[`payees.${i}`]}>
                {(p) => (
                  <input
                    {...p}
                    value={payee}
                    onChange={(e) => setPayee(i, e.target.value)}
                    disabled={locked}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Payee wallet address"
                    className={`${p.className} font-mono text-[13px]`}
                  />
                )}
              </Field>
            </div>
            <Button
              kind="quiet"
              className="mt-7"
              disabled={locked}
              aria-label={`Remove payee ${i + 1}`}
              onClick={() => setValues((v) => ({ ...v, payees: v.payees.filter((_, j) => j !== i) }))}
            >
              Remove
            </Button>
          </div>
        ))}
        {errors.payees && <p className="text-xs font-medium text-danger">{errors.payees}</p>}
        <Button
          disabled={locked || values.payees.length >= MAX_PAYEES}
          onClick={() => setValues((v) => ({ ...v, payees: [...v.payees, ""] }))}
        >
          Add payee
        </Button>
      </fieldset>

      <div className="flex flex-wrap gap-3 pt-1">
        <Button type="submit" kind="primary" disabled={locked} aria-busy={busy}>
          {busy ? busyLabel : submitLabel}
        </Button>
        {onCancel && (
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/** Deposit or withdraw: one amount, checked against what the source holds. */
export function AmountForm({
  label,
  submitLabel,
  busyLabel,
  available,
  sourceName,
  busy,
  disabled,
  blockedReason,
  onSubmit,
}: {
  label: string;
  submitLabel: string;
  busyLabel: string;
  /** What the source account holds, or null when unknown. */
  available: bigint | null;
  /** "Your wallet" / "The vault", used in the over-balance message. */
  sourceName: string;
  busy: boolean;
  disabled: boolean;
  /** Shown instead of the form when the action is impossible (for example no USDC in the wallet). */
  blockedReason?: string;
  onSubmit: (amount: bigint) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | undefined>();
  const locked = busy || disabled || Boolean(blockedReason);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locked) return;
    const result = validateAmount(text, available, sourceName);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(undefined);
    if (await onSubmit(result.value)) setText("");
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-2">
      <Field
        label={label}
        hint={available === null ? undefined : `${sourceName} holds ${formatUsdc(available)} USDC.`}
        error={error}
      >
        {(p) => (
          <div className="flex gap-2">
            <input
              {...p}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={locked}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
            />
            <Button kind="primary" type="submit" disabled={locked} aria-busy={busy} className="shrink-0">
              {busy ? busyLabel : submitLabel}
            </Button>
          </div>
        )}
      </Field>
      {blockedReason && <p className="text-xs text-warn">{blockedReason}</p>}
    </form>
  );
}
