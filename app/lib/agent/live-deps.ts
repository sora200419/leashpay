// The real wiring of /api/agent (devnet RPC, Claude, the paid API, the agent key), used by the route
// and by the devnet end-to-end test. Server only.
import Anthropic from "@anthropic-ai/sdk";
import { Connection } from "@solana/web3.js";

import { fetchVault, getProgram } from "../leashpay/client";
import { CONNECTION_CONFIG, RPC_URL, USDC_MINT } from "../leashpay/config";
import { handleReportRequest } from "../paid-api/handler";
import { agentConfig } from "../server/env";
import type { AgentHandlerDeps } from "./handler";
import { sendAgentPayment } from "./pay";

export function liveAgentDeps(
  limits: AgentHandlerDeps["limits"],
  env: Record<string, string | undefined> = process.env,
): AgentHandlerDeps {
  const rpc = new Connection(RPC_URL, CONNECTION_CONFIG);
  const program = getProgram(rpc);
  return {
    config: agentConfig(env),
    mint: USDC_MINT,
    limits,
    env,
    fetchVault: (owner) => fetchVault(program, owner),
    claude: (apiKey) => new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 }),
    // The paid API in-process: the same handler, Request and Response as the public /api/report, so
    // the server never fetches a URL built from request headers.
    paidApi: (config) => (request) =>
      handleReportRequest(request, {
        payee: config.payee,
        hmacSecret: config.hmacSecret,
        mint: USDC_MINT.toBase58(),
        connection: rpc,
        program,
        now: Date.now,
      }),
    pay: (config) => (payment, onSent) =>
      sendAgentPayment({ connection: rpc, program, agent: config.agent, onSent }, payment),
    now: Date.now,
  };
}
