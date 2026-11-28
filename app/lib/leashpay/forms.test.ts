import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { MAX_PAYEES as MAX_PAYEES_FORM, policyToForm, validateAmount, validatePolicyForm } from "./forms";

const owner = Keypair.generate().publicKey;
const agent = Keypair.generate().publicKey;
const payeeA = Keypair.generate().publicKey;
const payeeB = Keypair.generate().publicKey;

const valid = {
  agent: agent.toBase58(),
  perTxLimit: "5",
  dailyLimit: "20.5",
  payees: [payeeA.toBase58(), "", `  ${payeeB.toBase58()}  `],
};

describe("validatePolicyForm", () => {
  it("turns a valid form into a policy in minor units, skipping blank payee rows", () => {
    const r = validatePolicyForm(valid, owner);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.agent.equals(agent)).toBe(true);
    expect(r.value.perTxLimit).toBe(BigInt(5_000_000));
    expect(r.value.dailyLimit).toBe(BigInt(20_500_000));
    expect(r.value.allowedPayees.map((p) => p.toBase58())).toEqual([payeeA.toBase58(), payeeB.toBase58()]);
  });

  it("accepts no payees (the agent is then blocked from paying anyone)", () => {
    const r = validatePolicyForm({ ...valid, payees: [""] }, owner);
    expect(r.ok && r.value.allowedPayees).toEqual([]);
  });

  it("accepts per-payment limit equal to the daily limit", () => {
    expect(validatePolicyForm({ ...valid, perTxLimit: "20.5" }, owner).ok).toBe(true);
  });

  it("rejects a per-payment limit above the daily limit (program: InvalidLimits)", () => {
    const r = validatePolicyForm({ ...valid, perTxLimit: "20.500001" }, owner);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.perTxLimit).toMatch(/cannot be higher than the daily limit/);
  });

  it("rejects ambiguous, zero and over-precise amounts with the amount parser's message", () => {
    const r = validatePolicyForm({ ...valid, perTxLimit: "4,500", dailyLimit: "0" }, owner);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.perTxLimit).toMatch(/no thousands separators/);
      expect(r.errors.dailyLimit).toMatch(/greater than zero/);
    }
    const r2 = validatePolicyForm({ ...valid, dailyLimit: "1.1234567" }, owner);
    expect(!r2.ok && r2.errors.dailyLimit).toMatch(/at most 6 decimal/);
  });

  it("rejects a missing or invalid agent, and the owner as agent", () => {
    const empty = validatePolicyForm({ ...valid, agent: "  " }, owner);
    expect(!empty.ok && empty.errors.agent).toMatch(/Enter the agent/);
    const bad = validatePolicyForm({ ...valid, agent: "not-an-address" }, owner);
    expect(!bad.ok && bad.errors.agent).toMatch(/not a valid Solana address/);
    const self = validatePolicyForm({ ...valid, agent: owner.toBase58() }, owner);
    expect(!self.ok && self.errors.agent).toMatch(/separate key/);
  });

  it("rejects invalid and duplicate payees on their own row (program: DuplicatePayee)", () => {
    const r = validatePolicyForm({ ...valid, payees: [payeeA.toBase58(), "xyz", payeeA.toBase58()] }, owner);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors["payees.0"]).toBeUndefined();
      expect(r.errors["payees.1"]).toMatch(/not a valid Solana address/);
      expect(r.errors["payees.2"]).toMatch(/already on the list/);
    }
  });

  it(`rejects more than ${MAX_PAYEES_FORM} payees (program: TooManyPayees)`, () => {
    const six = Array.from({ length: MAX_PAYEES_FORM + 1 }, () => Keypair.generate().publicKey.toBase58());
    const r = validatePolicyForm({ ...valid, payees: six }, owner);
    expect(!r.ok && r.errors.payees).toMatch(/at most 5 payees/);
    const five = six.slice(0, MAX_PAYEES_FORM);
    expect(validatePolicyForm({ ...valid, payees: five }, owner).ok).toBe(true);
  });

  it("reports every field's error at once, not only the first", () => {
    const r = validatePolicyForm({ agent: owner.toBase58(), perTxLimit: "4,500", dailyLimit: "2", payees: ["xyz"] }, owner);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual(["agent", "payees.0", "perTxLimit"]);
    }
  });

  it("keeps u64 limits above 2^53 exact", () => {
    const max = "18446744073709.551615";
    const r = validatePolicyForm({ ...valid, perTxLimit: max, dailyLimit: max }, owner);
    expect(r.ok && r.value.dailyLimit).toBe(BigInt("18446744073709551615"));
  });

  it("round-trips an existing policy through the form", () => {
    const r = validatePolicyForm(valid, owner);
    if (!r.ok) throw new Error("expected valid");
    const back = validatePolicyForm(policyToForm(r.value), owner);
    expect(back.ok && back.value.dailyLimit).toBe(r.value.dailyLimit);
    expect(back.ok && back.value.allowedPayees.length).toBe(2);
  });
});

describe("MAX_PAYEES", () => {
  it("matches the program's constant", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile(new URL("../../../programs/leash_vault/src/constants.rs", import.meta.url), "utf8");
    expect(src).toMatch(new RegExp(`pub const MAX_PAYEES: usize = ${MAX_PAYEES_FORM};`));
  });
});

describe("validateAmount", () => {
  it("accepts an amount up to what the source holds", () => {
    expect(validateAmount("2.5", BigInt(2_500_000), "The vault")).toEqual({ ok: true, value: BigInt(2_500_000) });
  });

  it("rejects more than the source holds, naming the balance", () => {
    expect(validateAmount("2.500001", BigInt(2_500_000), "The vault")).toEqual({
      ok: false,
      error: "The vault holds only 2.50 USDC.",
    });
  });

  it("skips the balance check when the balance is unknown, but still parses strictly", () => {
    expect(validateAmount("1000", null, "Your wallet").ok).toBe(true);
    expect(validateAmount("1,5", null, "Your wallet").ok).toBe(false);
  });
});
