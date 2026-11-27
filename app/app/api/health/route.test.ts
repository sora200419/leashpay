import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// connection() needs a Next.js request context; outside Next it is a no-op for this test.
vi.mock("next/server", () => ({ connection: vi.fn(async () => undefined) }));

import { connection } from "next/server";

import { GET } from "./route";

const FIXED_NOW = new Date("2026-01-15T00:00:00.000Z");

describe("GET /api/health", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("returns ok with the configured program id, computed per request", async () => {
    vi.stubEnv("NEXT_PUBLIC_PROGRAM_ID", "HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg");

    const res = await GET();

    expect(connection).toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      network: "devnet",
      programId: "HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg",
      time: "2026-01-15T00:00:00.000Z",
    });
  });

  it("returns null program id when it is not configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_PROGRAM_ID", undefined);

    const body = await (await GET()).json();

    expect(body.programId).toBeNull();
  });

  it("never exposes server-only secrets", async () => {
    vi.stubEnv("AGENT_SECRET_KEY", "[1,2,3]");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test-not-real");

    const text = await (await GET()).text();

    expect(text).not.toContain("[1,2,3]");
    expect(text).not.toContain("sk-test-not-real");
  });
});
