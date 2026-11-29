import { Connection } from "@solana/web3.js";
import { connection as requestTime } from "next/server";

import { apiError } from "@/lib/errors";
import { getProgram } from "@/lib/leashpay/client";
import { CONNECTION_CONFIG, RPC_URL, USDC_MINT } from "@/lib/leashpay/config";
import { handleReportRequest } from "@/lib/paid-api/handler";
import { paidApiConfig } from "@/lib/server/env";

// Verification re-reads a lagging transaction and receipt a few times, each with a 15 s RPC timeout.
export const maxDuration = 150;

// The paid API: 402 with a signed quote, then the data once the payment is verified on devnet.
export async function GET(request: Request) {
  await requestTime(); // per request, never prerendered
  const result = paidApiConfig();
  if (!result.ok) return apiError("NOT_CONFIGURED", `Missing server settings: ${result.missing.join(", ")}.`);
  const rpc = new Connection(RPC_URL, CONNECTION_CONFIG);
  return handleReportRequest(request, {
    ...result.config,
    mint: USDC_MINT.toBase58(),
    connection: rpc,
    program: getProgram(rpc),
    now: Date.now,
  });
}
