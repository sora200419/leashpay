// /api/agent: limits, ownership proof, the Claude loop and what error bodies may contain. Fixed clock.
// Secret values are generated per run; none is written in this file.
import { createPrivateKey, randomBytes, sign } from "node:crypto";

import Anthropic from "@anthropic-ai/sdk";
import { Keypair, type PublicKey } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { VaultView } from "../leashpay/client";
import { agentConfig } from "../server/env";
import { AUTH_TTL_SECONDS, authorizationMessage } from "./auth";
import type { AgentEvent } from "./events";
import { type AgentHandlerDeps, handleAgentRequest, MAX_BODY_BYTES } from "./handler";
import { AGENT_MODEL, type ClaudeClient, MAX_MODEL_CALLS, RUN_BUDGET_MS } from "./loop";
import { clientKey, rateLimiter } from "./rate-limit";

const NOW = 1_800_000_000_000;
const NOW_SEC = NOW / 1000;
const owner = Keypair.generate();
const agent = Keypair.generate();
const MINT = Keypair.generate().publicKey;
/** Stands in for the Claude key: whatever it is, it must never appear in a response or a log. */
const sentinel = randomBytes(24).toString("hex");
const quoteSigning = randomBytes(32).toString("hex");
const ENV = {
  AGENT_SECRET_KEY: JSON.stringify(Array.from(agent.secretKey)),
  ANTHROPIC_API_KEY: sentinel,
  PAID_API_PAYEE: Keypair.generate().publicKey.toBase58(),
  QUOTE_HMAC_SECRET: quoteSigning,
};

/** ed25519 signature with a Solana keypair, as a wallet's signMessage would make it. */
function signWith(key: Keypair, message: string): string {
  const pkcs8 = Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    Buffer.from(key.secretKey.slice(0, 32)),
  ]);
  return sign(null, Buffer.from(message), createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" })).toString("base64");
}

function authorization({ signer = owner, ownerKey = owner.publicKey as PublicKey, expiresAt = NOW_SEC + AUTH_TTL_SECONDS } = {}) {
  const address = ownerKey.toBase58();
  return { owner: address, expiresAt, signature: signWith(signer, authorizationMessage(address, expiresAt)) };
}
const body = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ prompt: "Get the report", authorization: authorization(), ...over });

const vault = (over: Partial<VaultView> = {}): VaultView => ({
  address: Keypair.generate().publicKey,
  owner: owner.publicKey,
  agent: agent.publicKey,
  mint: MINT,
  perTxLimit: BigInt(5_000_000),
  dailyLimit: BigInt(20_000_000),
  spentToday: BigInt(0),
  dayStart: NOW_SEC,
  paused: false,
  allowedPayees: [],
  ...over,
});

const message = (content: unknown[], stop_reason: string) => ({ content, stop_reason }) as unknown as Anthropic.Beta.BetaMessage;
const text = (t: string) => message([{ type: "text", text: t }], "end_turn");
const toolUse = (id: string, stop = "tool_use") =>
  message([{ type: "thinking", thinking: "", signature: "s" }, { type: "tool_use", id, name: "fetch_report", input: {} }], stop);

let responses: (Anthropic.Beta.BetaMessage | Error)[];
let requests: Record<string, unknown>[];
let paidApiCalls: number;
let now: number;

const claude: ClaudeClient = {
  beta: {
    messages: {
      create: (async (params: Record<string, unknown>) => {
        requests.push(structuredClone(params));
        const next = responses.length > 1 ? responses.shift()! : responses[0];
        if (next instanceof Error) throw next;
        return next;
      }) as unknown as ClaudeClient["beta"]["messages"]["create"],
    },
  },
};

const limiter = (limit: number) => rateLimiter(limit, 60_000, () => now);

function deps(over: Partial<AgentHandlerDeps> = {}): AgentHandlerDeps {
  return {
    config: agentConfig(ENV),
    mint: MINT,
    limits: { perClient: limiter(100), global: limiter(100) },
    env: {},
    fetchVault: async () => vault(),
    claude: () => claude,
    paidApi: () => async () => {
      paidApiCalls++;
      return Response.json({}, { status: 500 });
    },
    pay: () => async () => ({ status: "not_sent", message: "unused" }),
    now: () => now,
    retryDelayMs: 0,
    ...over,
  };
}

const post = (content: string, d = deps(), headers: Record<string, string> = {}) =>
  handleAgentRequest(new Request("http://app.test/api/agent", { method: "POST", body: content, headers }), d);

/** An error response's status and code, after checking it carries no key material. */
async function failure(res: Response): Promise<[number, string]> {
  const raw = await res.text();
  for (const value of [ENV.AGENT_SECRET_KEY, sentinel, quoteSigning, "LEAKED"]) expect(raw).not.toContain(value);
  return [res.status, (JSON.parse(raw) as { error: { code: string } }).error.code];
}

async function events(res: Response): Promise<AgentEvent[]> {
  expect(res.status).toBe(200);
  return (await res.text()).trim().split("\n").map((line) => JSON.parse(line) as AgentEvent);
}

beforeEach(() => {
  responses = [text("Done.")];
  requests = [];
  paidApiCalls = 0;
  now = NOW;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("limits", () => {
  it("answers 429 with Retry-After over the per-client limit, then lets the next window through", async () => {
    const d = deps({ limits: { perClient: limiter(2), global: limiter(100) } });
    expect((await post(body(), d)).status).toBe(200);
    expect((await post("junk", d)).status).toBe(400);
    const third = await post(body(), d);
    expect(third.headers.get("Retry-After")).toBe("60");
    expect(await failure(third)).toEqual([429, "RATE_LIMITED"]);
    now += 60_000;
    expect((await post(body(), d)).status).toBe(200);
  });

  it("caps runs across all clients, counting only requests that proved vault ownership", async () => {
    const d = deps({ limits: { perClient: limiter(100), global: limiter(1) } });
    expect((await post(body({ authorization: authorization({ signer: Keypair.generate() }) }), d)).status).toBe(401);
    expect((await post(body(), d)).status).toBe(200);
    expect(await failure(await post(body(), d))).toEqual([429, "RATE_LIMITED"]);
    expect(requests).toHaveLength(1);
  });

  it("takes the client address from Vercel's headers only on Vercel", () => {
    const headers = new Headers({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "198.51.100.1" });
    expect(clientKey(headers, { VERCEL: "1" })).toBe("203.0.113.7");
    expect(clientKey(new Headers({ "x-real-ip": "203.0.113.8" }), { VERCEL: "1" })).toBe("203.0.113.8");
    expect(clientKey(headers, {})).toBe("local");
  });

  it("refuses a large body, declared or not", async () => {
    const big = body({ prompt: "x".repeat(MAX_BODY_BYTES) });
    expect(await failure(await post(big))).toEqual([413, "REQUEST_TOO_LARGE"]);
    expect(await failure(await post(body(), deps(), { "content-length": "999999" }))).toEqual([413, "REQUEST_TOO_LARGE"]);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const chunked = new Request("http://app.test/api/agent", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect(await failure(await handleAgentRequest(chunked, deps()))).toEqual([413, "REQUEST_TOO_LARGE"]);
    expect(requests).toHaveLength(0);
  });

  it("refuses a prompt that is empty, too long or has extra fields", async () => {
    for (const bad of [body({ prompt: "  " }), body({ prompt: "x".repeat(501) }), body({ vault: "x" }), "{"]) {
      expect(await failure(await post(bad))).toEqual([400, "INVALID_REQUEST"]);
    }
  });
});

describe("client identity through the route", () => {
  const from = (ip: string, forwardedFor = "198.51.100.1") => ({
    "x-vercel-forwarded-for": ip,
    "x-forwarded-for": forwardedFor,
  });

  it("on Vercel, limits each client address separately and ignores a changed x-forwarded-for", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const d = deps({ env: { VERCEL: "1" }, limits: { perClient: limiter(1), global: limiter(100) } });
    expect((await post(body(), d, from("203.0.113.7"))).status).toBe(200);
    expect((await post(body(), d, from("203.0.113.8"))).status).toBe(200);
    expect((await post(body(), d, from("203.0.113.7", "192.0.2.99"))).status).toBe(429);
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("203.0.");
    expect(logged).not.toContain("203.0.113.7");
  });
});

describe("a lagging RPC node", () => {
  it.each([
    ["no vault", null],
    ["the previous agent", vault({ agent: Keypair.generate().publicKey })],
  ])("is asked again when it first answers with %s", async (_label, stale) => {
    let reads = 0;
    const fetchVault = async () => (++reads === 1 ? stale : vault());
    expect((await post(body(), deps({ fetchVault }))).status).toBe(200);
    expect(reads).toBe(2);
  });

  it("is believed after three identical answers", async () => {
    let reads = 0;
    const fetchVault = async () => {
      reads++;
      return null;
    };
    expect(await failure(await post(body(), deps({ fetchVault })))).toEqual([404, "VAULT_NOT_FOUND"]);
    expect(reads).toBe(3);
  });
});

describe("a fallback hand-over inside one answer", () => {
  const block = (type: string, extra: Record<string, unknown> = {}) => ({ type, ...extra });
  const fallback = block("fallback", { from: { model: "a" }, to: { model: "b" } });
  const call = (id: string) => block("tool_use", { id, name: "fetch_report", input: {} });

  it("runs and replays only what follows the fallback block, keeping the block itself", async () => {
    const thinking = block("thinking", { thinking: "", signature: "s" });
    responses = [message([thinking, call("declined"), fallback, call("kept")], "tool_use"), text("Done.")];
    await events(await post(body()));
    expect(paidApiCalls).toBe(1);
    const history = requests[1].messages as { content: unknown }[];
    expect(history[1].content).toEqual([fallback, call("kept")]);
    expect(history[2].content).toMatchObject([{ tool_use_id: "kept" }]);
  });
});

describe("a browser that leaves", () => {
  it("stops further model calls", async () => {
    responses = [toolUse("t")];
    let release = () => {};
    const paidApi = () => async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return Response.json({}, { status: 500 });
    };
    const res = await post(body(), deps({ paidApi }));
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await res.body!.cancel();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests).toHaveLength(1);
  });
});

describe("who may run the agent", () => {
  it("requires the owner's own, unexpired, short-lived signature", async () => {
    const other = Keypair.generate();
    const good = authorization();
    const bad = [
      authorization({ signer: other }),
      authorization({ expiresAt: NOW_SEC }),
      authorization({ expiresAt: NOW_SEC + 2 * AUTH_TTL_SECONDS }),
      { ...good, owner: other.publicKey.toBase58() },
      { ...good, expiresAt: good.expiresAt - 1 },
      { ...good, owner: "nonsense" },
    ];
    for (const auth of bad) {
      expect(await failure(await post(body({ authorization: auth })))).toEqual([401, "UNAUTHORIZED"]);
    }
    expect(requests).toHaveLength(0);
  });

  it("requires a vault whose agent is this server's agent and whose token is the paid one", async () => {
    const cases: [AgentHandlerDeps["fetchVault"], number, string][] = [
      [async () => null, 404, "VAULT_NOT_FOUND"],
      [async () => vault({ agent: Keypair.generate().publicKey }), 403, "AGENT_NOT_REGISTERED"],
      [async () => vault({ mint: Keypair.generate().publicKey }), 403, "VAULT_MINT_MISMATCH"],
      [async () => Promise.reject(new Error("fetch failed\nLEAKED")), 503, "RPC_UNAVAILABLE"],
    ];
    for (const [fetchVault, status, code] of cases) {
      expect(await failure(await post(body(), deps({ fetchVault })))).toEqual([status, code]);
    }
    expect(requests).toHaveLength(0);
  });

  it("names missing or invalid settings without echoing any value", async () => {
    const config = agentConfig({ ...ENV, AGENT_SECRET_KEY: "LEAKED-not-json", ANTHROPIC_API_KEY: "", QUOTE_HMAC_SECRET: "LEAKED" });
    expect(config).toEqual({ ok: false, missing: ["QUOTE_HMAC_SECRET", "AGENT_SECRET_KEY", "ANTHROPIC_API_KEY"] });
    expect(await failure(await post(body(), deps({ config })))).toEqual([503, "NOT_CONFIGURED"]);
    expect(agentConfig({ ...ENV, PAID_API_PAYEE: "replace-me" })).toEqual({ ok: false, missing: ["PAID_API_PAYEE"] });
  });
});

describe("agent run", () => {
  it("feeds tool results back with the model's content unchanged and finishes", async () => {
    responses = [toolUse("t1"), text("The paid API is down.")];
    const out = await events(await post(body()));
    expect(out.map((e) => e.type)).toEqual(["tool", "text", "done"]);
    expect(paidApiCalls).toBe(1);
    expect(requests[0]).toMatchObject({
      model: AGENT_MODEL,
      fallbacks: "default",
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
    });
    const messages = requests[1].messages as { role: string; content: unknown }[];
    expect(messages[1]).toEqual({ role: "assistant", content: toolUse("t1").content });
    expect(messages[2]).toMatchObject({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", is_error: true }] });
  });

  it("stops after the maximum number of model calls", async () => {
    responses = [toolUse("t")];
    const out = await events(await post(body()));
    expect(requests).toHaveLength(MAX_MODEL_CALLS);
    expect(out.at(-1)).toMatchObject({ type: "error", code: "AGENT_STEP_LIMIT" });
  });

  it("starts no model call after the time budget", async () => {
    responses = [toolUse("t")];
    const paidApi = () => async () => {
      now += RUN_BUDGET_MS + 1;
      return Response.json({}, { status: 500 });
    };
    const out = await events(await post(body(), deps({ paidApi })));
    expect(requests).toHaveLength(1);
    expect(out.at(-1)).toMatchObject({ code: "AGENT_STEP_LIMIT" });
  });

  it("runs no tool from a cut-off or refused answer", async () => {
    for (const [stop, code] of [
      ["max_tokens", "AGENT_TRUNCATED"],
      ["refusal", "AGENT_REFUSED"],
    ]) {
      responses = [toolUse("t", stop)];
      expect((await events(await post(body()))).at(-1)).toMatchObject({ code });
    }
    expect(paidApiCalls).toBe(0);
  });

  it("reports a Claude API failure with a fixed message", async () => {
    const auth = new Anthropic.AuthenticationError(401, undefined, `bad key ${sentinel}`, new Headers());
    for (const error of [auth, new Error(`request failed\nrequest header: ${sentinel}`)]) {
      responses = [error];
      const raw = await (await post(body())).text();
      expect(raw).toContain("CLAUDE_UNAVAILABLE");
      expect(raw).not.toContain(sentinel);
    }
    const logged = vi.mocked(console.error).mock.calls.flat().join("\n");
    expect(logged).not.toContain("request header");
  });
});
