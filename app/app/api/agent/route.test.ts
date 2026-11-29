// GET /api/agent loads the agent key; its answer must carry only public facts.
import { randomBytes } from "node:crypto";

import { Keypair } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";

// connection() needs a Next.js request context; outside Next it is a no-op for this test.
vi.mock("next/server", () => ({ connection: vi.fn(async () => undefined) }));
// vitest does not read the tsconfig "@/" alias the route imports with.
vi.mock("@/lib/agent/handler", () => ({ handleAgentRequest: vi.fn() }));
vi.mock("@/lib/agent/live-deps", () => ({ liveAgentDeps: vi.fn() }));
vi.mock("@/lib/agent/rate-limit", async () => await import("../../../lib/agent/rate-limit"));
vi.mock("@/lib/paid-api/quote", async () => await import("../../../lib/paid-api/quote"));
vi.mock("@/lib/server/env", async () => await import("../../../lib/server/env"));

import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/agent", () => {
  it("returns the agent and payee addresses and the price, and no secret", async () => {
    const agent = Keypair.generate();
    const payee = Keypair.generate().publicKey.toBase58();
    const secrets = {
      AGENT_SECRET_KEY: JSON.stringify(Array.from(agent.secretKey)),
      QUOTE_HMAC_SECRET: randomBytes(32).toString("hex"),
      ANTHROPIC_API_KEY: randomBytes(24).toString("hex"),
    };
    for (const [name, value] of Object.entries({ ...secrets, PAID_API_PAYEE: payee })) vi.stubEnv(name, value);

    const raw = await (await GET()).text();

    expect(JSON.parse(raw)).toEqual({ configured: true, agent: agent.publicKey.toBase58(), payee, price: "2000000" });
    for (const value of Object.values(secrets)) expect(raw).not.toContain(value);
  });
});
