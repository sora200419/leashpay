import { connection as requestTime } from "next/server";

import { handleAgentRequest } from "@/lib/agent/handler";
import { liveAgentDeps } from "@/lib/agent/live-deps";
import { rateLimiter } from "@/lib/agent/rate-limit";
import { REPORT_PRICE } from "@/lib/paid-api/quote";
import { agentConfig } from "@/lib/server/env";

// One run: a few Claude calls and at most two payments (see the budgets in lib/agent). Generous, so a
// payment started late in a run can finish even when RPC calls are slow; it is not a guarantee, which
// is why each signature is streamed before its transaction is sent.
export const maxDuration = 300;

const limits = {
  perClient: rateLimiter(8, 60_000),
  global: rateLimiter(40, 10 * 60_000),
};

/** Public facts the console needs to set up a vault for the demo agent. No secrets. */
export async function GET() {
  await requestTime();
  const result = agentConfig();
  if (!result.ok) return Response.json({ configured: false, missing: result.missing });
  return Response.json({
    configured: true,
    agent: result.config.agent.publicKey.toBase58(),
    payee: result.config.payee,
    price: REPORT_PRICE.toString(),
  });
}

export async function POST(request: Request) {
  return handleAgentRequest(request, liveAgentDeps(limits));
}
