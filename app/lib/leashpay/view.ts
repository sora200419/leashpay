// Pure display helpers for the owner dashboard.
import type { PublicKey } from "@solana/web3.js";

export function shortAddress(address: PublicKey | string, chars = 4): string {
  const text = address.toString();
  return text.length <= chars * 2 + 1 ? text : `${text.slice(0, chars)}…${text.slice(-chars)}`;
}

/** Share of `part` in `whole` as a percentage 0–100, computed in bigint so u64 amounts stay exact. */
export function percentOf(part: bigint, whole: bigint): number {
  if (whole <= BigInt(0) || part <= BigInt(0)) return 0;
  if (part >= whole) return 100;
  return Number((part * BigInt(10_000)) / whole) / 100;
}

export interface LeashMeter {
  /** Left of today's daily limit (never negative). */
  remaining: bigint;
  /** The largest single payment the agent could make right now: min(per-tx limit, remaining). */
  nextMax: bigint;
  spentPct: number;
  nextPct: number;
}

/** What today's budget looks like, given the spent amount from `dailyWindow`. */
export function leashMeter(spent: bigint, dailyLimit: bigint, perTxLimit: bigint): LeashMeter {
  const remaining = spent >= dailyLimit ? BigInt(0) : dailyLimit - spent;
  const nextMax = perTxLimit < remaining ? perTxLimit : remaining;
  const spentPct = percentOf(spent, dailyLimit);
  return { remaining, nextMax, spentPct, nextPct: Math.min(percentOf(nextMax, dailyLimit), 100 - spentPct) };
}

/** "13h 20m", "4m", "under a minute"; for the daily window reset. */
export function formatCountdown(seconds: number): string {
  if (seconds <= 0) return "now";
  if (seconds < 60) return "under a minute";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/** A chain timestamp (unix seconds) as local date and time. */
export function formatTimestamp(unixSeconds: number, timeZone?: string): string {
  return new Date(unixSeconds * 1000).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
}
