// POST /api/agent: limits, then proof of vault ownership, then one bounded agent run streamed as
// newline-delimited JSON events. Error responses carry fixed messages only.
import type { PublicKey } from "@solana/web3.js";
import { z } from "zod";

import { API_ERRORS, apiError } from "../errors";
import type { VaultView } from "../leashpay/client";
import { sanitize } from "../leashpay/errors";
import type { AgentConfig, ConfigResult } from "../server/env";
import { authorizedOwner } from "./auth-verify";
import { type AgentEvent, MAX_PROMPT_CHARS } from "./events";
import { type ClaudeClient, runAgent } from "./loop";
import { clientKey, type RateLimiter } from "./rate-limit";
import { createToolRunner, type ToolDeps } from "./tools";

export const MAX_BODY_BYTES = 4096;
const VAULT_READ_ATTEMPTS = 3;

export const agentRequestSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(MAX_PROMPT_CHARS),
  authorization: z.strictObject({
    owner: z.string().max(44),
    expiresAt: z.number().int().positive(),
    signature: z.string().max(100),
  }),
});

export interface AgentHandlerDeps {
  config: ConfigResult<AgentConfig>;
  mint: PublicKey;
  limits: { perClient: RateLimiter; global: RateLimiter };
  env?: Record<string, string | undefined>;
  fetchVault: (owner: PublicKey) => Promise<VaultView | null>;
  claude: (apiKey: string) => ClaudeClient;
  paidApi: (config: AgentConfig) => ToolDeps["paidApi"];
  pay: (config: AgentConfig) => ToolDeps["pay"];
  now: () => number;
  /** Delay between vault re-reads. */
  retryDelayMs?: number;
}

/** Reads at most MAX_BODY_BYTES, whatever Content-Length claims; `null` when the body is larger. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null; // rejected by the schema below
  }
}

const limited = (retryAfterSec: number) =>
  apiError("RATE_LIMITED", undefined, undefined, { "Retry-After": String(retryAfterSec) });

/** Enough of an address to check the header after deploying, without logging it whole. */
const masked = (key: string) => (key.length > 6 ? `${key.slice(0, 6)}…` : key);

export async function handleAgentRequest(request: Request, deps: AgentHandlerDeps): Promise<Response> {
  const key = clientKey(request.headers, deps.env);
  if (deps.env?.VERCEL) console.log("agent request from client", masked(key));
  const client = deps.limits.perClient.hit(key);
  if (!client.ok) return limited(client.retryAfterSec);

  const text = await readBody(request);
  if (text === null) return apiError("REQUEST_TOO_LARGE");
  if (!deps.config.ok) {
    return apiError("NOT_CONFIGURED", `Missing server settings: ${deps.config.missing.join(", ")}.`);
  }
  const config = deps.config.config;

  const body = agentRequestSchema.safeParse(parseJson(text));
  if (!body.success) return apiError("INVALID_REQUEST", `Send a prompt of 1 to ${MAX_PROMPT_CHARS} characters.`);
  const owner = authorizedOwner(body.data.authorization, Math.floor(deps.now() / 1000));
  if (!owner) return apiError("UNAUTHORIZED");

  // One answer from a load-balanced RPC is not a fact: right after "Use the demo agent" a lagging node
  // can still answer with no vault or the old agent, so ask again before refusing.
  let vault: VaultView | null = null;
  try {
    for (let attempt = 1; ; attempt++) {
      vault = await deps.fetchVault(owner);
      if (vault?.agent.equals(config.agent.publicKey) || attempt >= VAULT_READ_ATTEMPTS) break;
      await new Promise((resolve) => setTimeout(resolve, deps.retryDelayMs ?? 1000));
    }
  } catch (err) {
    console.error("agent route, vault read:", sanitize(err));
    return apiError("RPC_UNAVAILABLE", "The Solana devnet RPC did not answer. Try again.");
  }
  if (!vault) return apiError("VAULT_NOT_FOUND");
  if (!vault.agent.equals(config.agent.publicKey)) {
    return apiError("AGENT_NOT_REGISTERED", `Set your vault's agent to ${config.agent.publicKey.toBase58()} first.`);
  }
  if (!vault.mint.equals(deps.mint)) return apiError("VAULT_MINT_MISMATCH");

  // Counted only for requests that would reach Claude, so junk cannot use up everyone's quota.
  const global = deps.limits.global.hit("all");
  if (!global.ok) return limited(global.retryAfterSec);

  const encoder = new TextEncoder();
  let open = true;
  const cancelled = () => !open;
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      open = false; // the browser left; a payment already started still runs to its end
    },
    async start(controller) {
      const emit = (event: AgentEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false;
        }
      };
      try {
        const tools = createToolRunner({
          paidApi: deps.paidApi(config),
          pay: deps.pay(config),
          owner,
          mint: deps.mint,
          emit,
          now: deps.now,
          cancelled,
        });
        await runAgent(body.data.prompt, {
          client: deps.claude(config.anthropicApiKey),
          runTool: tools.run,
          emit,
          now: deps.now,
          cancelled,
        });
      } catch (err) {
        console.error("agent run:", sanitize(err));
        emit({ type: "error", code: "AGENT_FAILED", message: API_ERRORS.AGENT_FAILED.message });
      }
      if (open) controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
