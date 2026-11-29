// Browser-side helpers of the agent console: no secrets, no node: imports.
import { PublicKey } from "@solana/web3.js";

import type { PolicyInput, VaultView } from "../leashpay/client";
import type { Report } from "../paid-api/report";
import type { ConsoleAuthorization } from "./auth";
import type { AgentEvent } from "./events";

export type AgentInfo =
  | { configured: false; missing: string[] }
  | { configured: true; agent: string; payee: string; price: string };

/** Longer than the route's own limit, so the browser never gives up first. */
const RUN_TIMEOUT_MS = 310_000;

export async function fetchAgentInfo(): Promise<AgentInfo> {
  const res = await fetch("/api/agent", { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`The agent settings could not be read (HTTP ${res.status}).`);
  return (await res.json()) as AgentInfo;
}

export function vaultReadyForAgent(vault: VaultView, agent: string, payee: string): boolean {
  return vault.agent.toBase58() === agent && vault.allowedPayees.some((p) => p.toBase58() === payee);
}

/** The vault's policy with the demo agent as agent and the paid API allowed; limits are kept. */
export function demoPolicy(
  vault: VaultView,
  agent: string,
  payee: string,
): { ok: true; policy: PolicyInput } | { ok: false; error: string } {
  const listed = vault.allowedPayees.some((p) => p.toBase58() === payee);
  const allowedPayees = listed ? vault.allowedPayees : [...vault.allowedPayees, new PublicKey(payee)];
  if (allowedPayees.length > 5) {
    return { ok: false, error: "The vault already allows 5 payees. Remove one in the policy editor first." };
  }
  return {
    ok: true,
    policy: { agent: new PublicKey(agent), perTxLimit: vault.perTxLimit, dailyLimit: vault.dailyLimit, allowedPayees },
  };
}

/** Calls `onEvent` for each complete line of a newline-delimited JSON stream. */
export async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (event: AgentEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffered += decoder.decode(value, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      if (line) onEvent(JSON.parse(line) as AgentEvent);
    }
  }
}

/** A sent payment whose outcome never arrived (the stream broke): its signature, else `null`. */
export function unresolvedPayment(events: AgentEvent[]): string | null {
  let open: string | null = null;
  for (const event of events) {
    if (event.type === "sent") open = event.signature;
    if (event.type === "payment") open = null;
  }
  return open;
}

/**
 * The proof of a report payment that may have gone through without the report arriving (not released,
 * outcome unknown, or the stream broke): redeeming it costs nothing. `null` when there is none.
 */
export function redeemableProof(events: AgentEvent[]): string | null {
  let open: { signature: string; proof: string } | null = null;
  for (const event of events) {
    if (event.type === "sent" && event.proof) open = { signature: event.signature, proof: event.proof };
    if (event.type === "report") open = null;
    if (event.type === "payment" && event.signature === open?.signature && event.status === "rejected") open = null;
  }
  return open?.proof ?? null;
}

/** Fetches the report with a payment that was already made. Never pays. */
export async function redeemReport(proof: string): Promise<Report> {
  const res = await fetch("/api/report", { headers: { "x-payment": proof }, signal: AbortSignal.timeout(60_000) });
  const body = (await res.json().catch(() => null)) as { report?: Report; error?: { message: string } } | null;
  if (!res.ok || !body?.report) throw new Error(body?.error?.message ?? `The report service answered HTTP ${res.status}.`);
  return body.report;
}

export class AgentRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AgentRequestError";
  }
}

export async function runAgentRequest(
  prompt: string,
  authorization: ConsoleAuthorization,
  onEvent: (event: AgentEvent) => void,
): Promise<void> {
  const res = await fetch("/api/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, authorization }),
    signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
  });
  if (!res.ok || !res.body) {
    const error = ((await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null)?.error;
    throw new AgentRequestError(error?.code ?? `HTTP_${res.status}`, error?.message ?? "The agent did not answer.");
  }
  await readEvents(res.body, onEvent);
}
