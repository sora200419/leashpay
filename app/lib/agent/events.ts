// What a run of the agent reports, one JSON object per line. Shared by the route and the console.
import type { Report } from "../paid-api/report";

export const MAX_PROMPT_CHARS = 500;

export interface PaymentEvent {
  type: "payment";
  status: "paid" | "rejected" | "not_sent" | "unknown";
  /** Minor units as a decimal string. */
  amount: string;
  payee: string;
  signature?: string;
  errorName?: string;
  message?: string;
  receipt?: string;
}

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; detail: string }
  | { type: "quote"; amount: string; payee: string; expiry: number }
  /** The payment is leaving; its outcome follows. `proof` redeems a report payment on /api/report. */
  | { type: "sent"; signature: string; proof?: string }
  | PaymentEvent
  | { type: "report"; report: Report }
  | { type: "error"; code: string; message: string }
  | { type: "done" };
