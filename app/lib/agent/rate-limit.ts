// Fixed-window counters in memory. On Vercel each instance has its own, so this slows abuse down and
// bounds cost per instance; it is not an exact quota.

export interface RateLimiter {
  /** Counts one request; `retryAfterSec` is set when it is over the limit. */
  hit(key: string): { ok: true } | { ok: false; retryAfterSec: number };
}

const MAX_KEYS = 10_000;

export function rateLimiter(limit: number, windowMs: number, now: () => number = Date.now): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    hit(key) {
      const at = now();
      let window = windows.get(key);
      if (!window || at - window.start >= windowMs) {
        if (windows.size >= MAX_KEYS) windows.clear(); // never grow without bound
        window = { start: at, count: 0 };
        windows.set(key, window);
      }
      if (window.count >= limit) {
        return { ok: false, retryAfterSec: Math.ceil((window.start + windowMs - at) / 1000) };
      }
      window.count++;
      return { ok: true };
    },
  };
}

/**
 * The caller's identity for the per-IP limit. On Vercel the platform overwrites these headers with the
 * client's address; anywhere else they can be forged, so everyone shares one bucket.
 */
export function clientKey(headers: Headers, env: Record<string, string | undefined> = process.env): string {
  if (!env.VERCEL) return "local";
  const forwarded = headers.get("x-vercel-forwarded-for") ?? headers.get("x-real-ip") ?? "";
  return forwarded.split(",")[0].trim() || "unknown";
}
