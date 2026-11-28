import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { formatCountdown, formatTimestamp, leashMeter, percentOf, shortAddress } from "./view";

const usdc = (n: number) => BigInt(Math.round(n * 1_000_000));

describe("leashMeter", () => {
  it("caps the next payment at the per-payment limit while plenty is left", () => {
    const m = leashMeter(usdc(7.5), usdc(20), usdc(5));
    expect(m.remaining).toBe(usdc(12.5));
    expect(m.nextMax).toBe(usdc(5));
    expect(m.spentPct).toBe(37.5);
    expect(m.nextPct).toBe(25);
  });

  it("caps the next payment at what is left near the daily limit", () => {
    const m = leashMeter(usdc(18), usdc(20), usdc(5));
    expect(m.remaining).toBe(usdc(2));
    expect(m.nextMax).toBe(usdc(2));
    expect(m.spentPct + m.nextPct).toBe(100);
  });

  it("shows nothing left at, or past, the daily limit", () => {
    for (const spent of [usdc(20), usdc(25)]) {
      const m = leashMeter(spent, usdc(20), usdc(5));
      expect(m.remaining).toBe(BigInt(0));
      expect(m.nextMax).toBe(BigInt(0));
      expect(m.spentPct).toBe(100);
      expect(m.nextPct).toBe(0);
    }
  });

  it("stays exact for u64 amounts above 2^53", () => {
    const max = BigInt("18446744073709551615");
    const m = leashMeter(max - BigInt(1), max, max);
    expect(m.remaining).toBe(BigInt(1));
    expect(m.nextMax).toBe(BigInt(1));
  });
});

describe("percentOf", () => {
  it("is 0 for a zero whole or zero part, 100 at or above the whole", () => {
    expect(percentOf(BigInt(5), BigInt(0))).toBe(0);
    expect(percentOf(BigInt(0), BigInt(5))).toBe(0);
    expect(percentOf(BigInt(5), BigInt(5))).toBe(100);
    expect(percentOf(BigInt(1), BigInt(3))).toBe(33.33);
  });
});

describe("formatCountdown", () => {
  it("formats hours and minutes, minutes, and the last minute", () => {
    expect(formatCountdown(13 * 3600 + 20 * 60 + 59)).toBe("13h 20m");
    expect(formatCountdown(4 * 60 + 5)).toBe("4m");
    expect(formatCountdown(59)).toBe("under a minute");
    expect(formatCountdown(0)).toBe("now");
    expect(formatCountdown(-10)).toBe("now");
  });
});

describe("shortAddress", () => {
  it("keeps the first and last characters", () => {
    const key = Keypair.generate().publicKey;
    const text = key.toBase58();
    expect(shortAddress(key)).toBe(`${text.slice(0, 4)}…${text.slice(-4)}`);
    expect(shortAddress("abc")).toBe("abc");
  });
});

describe("formatTimestamp", () => {
  it("formats a fixed chain timestamp in the given zone", () => {
    // 2026-11-28 05:00:00 UTC = 13:00 in Kuala Lumpur.
    const ts = Date.UTC(2026, 10, 28, 5, 0, 0) / 1000;
    expect(formatTimestamp(ts, "UTC")).toBe("28 Nov 2026, 05:00");
    expect(formatTimestamp(ts, "Asia/Kuala_Lumpur")).toBe("28 Nov 2026, 13:00");
  });
});
