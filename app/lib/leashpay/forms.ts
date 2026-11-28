// Validation of the owner's forms. Mirrors the program's own checks (Vault::validate_policy) so a bad
// policy is caught before the wallet prompt; the program still enforces every rule on-chain.
import { PublicKey } from "@solana/web3.js";
import { z } from "zod";

import { formatUsdc, parseUsdc } from "./amounts";
import type { PolicyInput } from "./client";

/** Must match MAX_PAYEES in programs/leash_vault/src/constants.rs. */
export const MAX_PAYEES = 5;

export interface PolicyFormValues {
  agent: string;
  perTxLimit: string;
  dailyLimit: string;
  /** One row per input; blank rows are ignored. */
  payees: string[];
}

/** Field errors keyed by field name, or `payees.<row>` for a payee row. */
export type FormErrors = Record<string, string>;

function toAddress(text: string): PublicKey | null {
  try {
    return new PublicKey(text);
  } catch {
    return null;
  }
}

const address = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter the ${label}.`)
    .transform((text, ctx) => {
      const key = toAddress(text);
      if (!key) {
        ctx.addIssue({ code: "custom", message: `That is not a valid Solana address.` });
        return z.NEVER;
      }
      return key;
    });

const usdc = z.string().transform((text, ctx) => {
  const parsed = parseUsdc(text);
  if (!parsed.ok) {
    ctx.addIssue({ code: "custom", message: parsed.error });
    return z.NEVER;
  }
  return parsed.value;
});

// Blank rows are skipped; each bad row gets its own error (path payees.<row>).
const payeeRows = z.array(z.string()).transform((rows, ctx) => {
  const payees: PublicKey[] = [];
  rows.forEach((row, i) => {
    const text = row.trim();
    if (text === "") return;
    const key = toAddress(text);
    if (!key) {
      ctx.addIssue({ code: "custom", path: [i], message: "That is not a valid Solana address." });
    } else if (payees.some((p) => p.equals(key))) {
      ctx.addIssue({ code: "custom", path: [i], message: "This payee is already on the list." });
    } else {
      payees.push(key);
    }
  });
  if (payees.length > MAX_PAYEES) {
    ctx.addIssue({ code: "custom", message: `A vault allows at most ${MAX_PAYEES} payees.` });
  }
  return payees;
});

// Per-field checks live on the fields so all of them are reported at once; only the
// cross-field limit check waits until both amounts parse.
function policySchema(owner: PublicKey) {
  return z
    .object({
      agent: address("agent's address").refine((key) => !key.equals(owner), {
        message: "Use a separate key for the agent, not the wallet that owns the vault.",
      }),
      perTxLimit: usdc,
      dailyLimit: usdc,
      payees: payeeRows,
    })
    .refine((form) => form.perTxLimit <= form.dailyLimit, {
      path: ["perTxLimit"],
      message: "The per-payment limit cannot be higher than the daily limit.",
    })
    .transform(
      (form): PolicyInput => ({
        agent: form.agent,
        perTxLimit: form.perTxLimit,
        dailyLimit: form.dailyLimit,
        allowedPayees: form.payees,
      }),
    );
}

function collectErrors(issues: z.core.$ZodIssue[]): FormErrors {
  const errors: FormErrors = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join(".") || "form";
    errors[key] ??= issue.message;
  }
  return errors;
}

export type Validated<T> = { ok: true; value: T } | { ok: false; errors: FormErrors };

export function validatePolicyForm(values: PolicyFormValues, owner: PublicKey): Validated<PolicyInput> {
  const result = policySchema(owner).safeParse(values);
  return result.success ? { ok: true, value: result.data } : { ok: false, errors: collectErrors(result.error.issues) };
}

/** The form values that show an existing policy. */
export function policyToForm(policy: PolicyInput): PolicyFormValues {
  return {
    agent: policy.agent.toBase58(),
    perTxLimit: formatUsdc(policy.perTxLimit),
    dailyLimit: formatUsdc(policy.dailyLimit),
    payees: policy.allowedPayees.map((p) => p.toBase58()),
  };
}

/**
 * A deposit or withdrawal amount. `available` is what the source holds (`null` = unknown);
 * the program and token program still reject an overdraft.
 */
export function validateAmount(
  input: string,
  available: bigint | null,
  source: string,
): { ok: true; value: bigint } | { ok: false; error: string } {
  const parsed = parseUsdc(input);
  if (!parsed.ok) return parsed;
  if (available !== null && parsed.value > available) {
    return { ok: false, error: `${source} holds only ${formatUsdc(available)} USDC.` };
  }
  return parsed;
}
