import { describe, expect, it } from "vitest";

import { formatUsdc, MAX_U64, parseUsdc } from "./amounts";

const ok = (input: string) => {
  const r = parseUsdc(input);
  if (!r.ok) throw new Error(`expected "${input}" to parse, got: ${r.error}`);
  return r.value;
};
const err = (input: string) => {
  const r = parseUsdc(input);
  if (r.ok) throw new Error(`expected "${input}" to be rejected, got ${r.value}`);
  return r.error;
};

describe("parseUsdc", () => {
  it("parses whole and decimal amounts into minor units", () => {
    expect(ok("12")).toBe(BigInt(12_000_000));
    expect(ok("12.5")).toBe(BigInt(12_500_000));
    expect(ok("0.000001")).toBe(BigInt(1));
    expect(ok(" 4500 ")).toBe(BigInt(4_500_000_000));
  });

  it("rejects ambiguous thousands or decimal separators instead of guessing", () => {
    expect(err("4,500")).toMatch(/separator/);
    expect(err("4,5")).toMatch(/separator/);
    expect(err("1 000")).toMatch(/separator/);
    expect(err("1'000")).toMatch(/separator/);
  });

  it("rejects more than 6 decimals, signs, exponents and junk", () => {
    expect(err("0.0000001")).toMatch(/6 decimal/);
    expect(err("-1")).toBeTruthy();
    expect(err("+1")).toBeTruthy();
    expect(err("1e3")).toBeTruthy();
    expect(err("1.")).toBeTruthy();
    expect(err(".5")).toBeTruthy();
    expect(err("abc")).toBeTruthy();
    expect(err("")).toMatch(/Enter an amount/);
  });

  it("rejects zero and values above u64", () => {
    expect(err("0")).toMatch(/greater than zero/);
    expect(err("0.000000")).toMatch(/greater than zero/);
    const maxWhole = (MAX_U64 / BigInt(1_000_000)).toString();
    expect(ok(maxWhole)).toBeLessThanOrEqual(MAX_U64);
    expect(err(`${maxWhole}0`)).toMatch(/too large/);
  });
});

describe("formatUsdc", () => {
  it("shows 2 to 6 decimals without thousands separators", () => {
    expect(formatUsdc(BigInt(2_000_000))).toBe("2.00");
    expect(formatUsdc(BigInt(2_500_000))).toBe("2.50");
    expect(formatUsdc(BigInt(1_500_001))).toBe("1.500001");
    expect(formatUsdc(BigInt(0))).toBe("0.00");
    expect(formatUsdc(BigInt(4_500_000_000))).toBe("4500.00");
  });

  it("round-trips with parseUsdc", () => {
    for (const s of ["1.00", "0.000001", "123.456789", "4500.10"]) {
      expect(formatUsdc(ok(s))).toBe(s);
    }
  });
});
