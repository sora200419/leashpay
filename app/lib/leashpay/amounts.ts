// USDC amounts typed by people → on-chain minor units (u64, 6 decimals), and back for display.
// Never guess a number format: "4,500" could mean 4500 or 4.5, so separators are rejected.

export const USDC_DECIMALS = 6;
const SCALE = BigInt(10) ** BigInt(USDC_DECIMALS);
export const MAX_U64 = (BigInt(1) << BigInt(64)) - BigInt(1);

export type ParseResult = { ok: true; value: bigint } | { ok: false; error: string };

/** Parses a positive USDC amount such as "12", "12.5" or "0.000001" into minor units. */
export function parseUsdc(input: string): ParseResult {
  const text = input.trim();
  if (text === "") return { ok: false, error: "Enter an amount." };
  if (/[,\s']/.test(text)) {
    return {
      ok: false,
      error: "Use a dot for decimals and no thousands separators (for example 4500 or 4.5).",
    };
  }
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return { ok: false, error: "Enter a plain positive number, for example 12.5." };
  const [, whole, frac = ""] = match;
  if (frac.length > USDC_DECIMALS) {
    return { ok: false, error: `USDC has at most ${USDC_DECIMALS} decimal places.` };
  }
  const value = BigInt(whole) * SCALE + BigInt(frac.padEnd(USDC_DECIMALS, "0"));
  if (value === BigInt(0)) return { ok: false, error: "Amount must be greater than zero." };
  if (value > MAX_U64) return { ok: false, error: "Amount is too large." };
  return { ok: true, value };
}

/** Formats minor units as a USDC string with 2–6 decimals and no thousands separators. */
export function formatUsdc(minor: bigint): string {
  const negative = minor < BigInt(0);
  const abs = negative ? -minor : minor;
  const whole = abs / SCALE;
  let frac = (abs % SCALE).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}
