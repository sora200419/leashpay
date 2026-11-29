// The tools Claude can call, and the state of one run. The model chooses WHICH quote to pay or which
// address to send to; amounts, payee and memo of a quote come from the signed quote the server holds,
// and the vault program enforces the owner's limits on whatever is sent.
import type Anthropic from "@anthropic-ai/sdk";
import { createHash, randomBytes } from "node:crypto";

import { PublicKey } from "@solana/web3.js";
import { z } from "zod";

import { formatUsdc, parseUsdc } from "../leashpay/amounts";
import { sanitize } from "../leashpay/errors";
import { encodePaymentProof, memoHashForNonce, type Quote, quoteSchema } from "../paid-api/quote";
import type { Report } from "../paid-api/report";
import { PAYMENT_HEADER } from "../paid-api/handler";
import type { AgentEvent } from "./events";
import type { AgentPaymentRequest, PaymentOutcome } from "./pay";

/** Payment transactions one run may send, whether they succeed or are rejected. */
export const MAX_PAYMENTS_PER_RUN = 2;
/** No new payment after this, to leave time for its confirmation inside the route's time limit. */
export const PAYMENT_CUTOFF_MS = 55_000;

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "fetch_report",
    description:
      "Request the paid Solana DeFi report. Without a payment the API answers HTTP 402 with a price quote. Pay it with pay_quote, which returns the report.",
    strict: true,
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "pay_quote",
    description: "Pay a quote from fetch_report through the owner's vault, then fetch the report with the proof of payment.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { quote_id: { type: "string", description: "The quote_id returned by fetch_report." } },
      required: ["quote_id"],
      additionalProperties: false,
    },
  },
  {
    name: "send_payment",
    description:
      "Send USDC from the owner's vault to any wallet address. The vault program enforces the owner's per-payment limit, daily limit, allowed payees and pause switch, and rejects what breaks them.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        payee: { type: "string", description: "Base58 wallet address of the recipient." },
        amount_usdc: { type: "string", description: 'Amount in USDC with a dot for decimals, e.g. "2" or "12.5".' },
      },
      required: ["payee", "amount_usdc"],
      additionalProperties: false,
    },
  },
];

const inputs = {
  fetch_report: z.strictObject({}),
  pay_quote: z.strictObject({ quote_id: z.string().max(64) }),
  send_payment: z.strictObject({ payee: z.string().max(64), amount_usdc: z.string().max(32) }),
};

export interface ToolDeps {
  /** The paid API, called with the same Request and Response as its public route. */
  paidApi: (request: Request) => Promise<Response>;
  pay: (request: AgentPaymentRequest, onSent: (signature: string) => void) => Promise<PaymentOutcome>;
  owner: PublicKey;
  mint: PublicKey;
  emit: (event: AgentEvent) => void;
  now: () => number;
  /** True once the browser has gone away. */
  cancelled?: () => boolean;
}

export interface ToolResult {
  content: string;
  isError?: boolean;
}

const result = (data: unknown): ToolResult => ({ content: JSON.stringify(data) });
const refuse = (message: string): ToolResult => ({ content: message, isError: true });

export function createToolRunner(deps: ToolDeps) {
  const startedAt = deps.now();
  const quotes = new Map<string, Quote>();
  /** Quotes that already have a payment transaction: never send a second one. */
  const settled = new Map<string, PaymentOutcome>();
  let sent = 0;
  let unknownOutcome = false;
  /** A quote was paid and its report has not been released (yet). */
  let undelivered = false;

  const paidApi = (header?: string) =>
    deps.paidApi(
      new Request("http://paid-api.internal/api/report", header ? { headers: { [PAYMENT_HEADER]: header } } : {}),
    );

  /** Why no further payment may be sent, if any. */
  function paymentBlocked(): string | null {
    if (deps.cancelled?.()) return "The user left. No more payments.";
    if (undelivered) return "A payment of this run was made but its report was not delivered. No more payments in this run.";
    if (unknownOutcome) return "A payment of this run has an unknown outcome. No more payments until the owner checks it.";
    if (sent >= MAX_PAYMENTS_PER_RUN) return `This run already sent ${MAX_PAYMENTS_PER_RUN} payment transactions, the most one run may send.`;
    if (deps.now() - startedAt > PAYMENT_CUTOFF_MS) return "This run is out of time for another payment. Ask the user to start a new one.";
    return null;
  }

  /** `quote`: set for a report payment, so the browser gets the proof that redeems it. */
  async function pay(payee: PublicKey, amount: bigint, memoHash: Uint8Array, quote?: Quote): Promise<PaymentOutcome> {
    sent++;
    let signature = "";
    let outcome: PaymentOutcome;
    try {
      outcome = await deps.pay({ owner: deps.owner, mint: deps.mint, payee, amount, memoHash }, (sentSignature) => {
        signature = sentSignature;
        const proof = quote ? encodePaymentProof({ quote, txSignature: signature }) : undefined;
        deps.emit({ type: "sent", signature, proof });
      });
    } catch (err) {
      // pay.ts reports every failure as an outcome; anything thrown leaves the payment unaccounted for.
      console.error("agent payment:", sanitize(err));
      outcome = { status: "unknown", signature, message: "The payment's result is unknown. Do not pay again." };
    }
    if (outcome.status === "unknown") unknownOutcome = true;
    if (outcome.status === "not_sent") sent--;
    deps.emit({ type: "payment", amount: amount.toString(), payee: payee.toBase58(), ...outcome });
    return outcome;
  }

  async function fetchReport(): Promise<ToolResult> {
    const response = await paidApi();
    const body = (await response.json()) as { quote?: unknown; error?: { code: string } };
    const quote = quoteSchema.safeParse(body.quote);
    if (response.status !== 402 || !quote.success) return refuse(`The paid API answered ${response.status} without a usable quote.`);
    quotes.set(quote.data.nonce, quote.data);
    const amount = formatUsdc(BigInt(quote.data.price));
    deps.emit({ type: "quote", amount: quote.data.price, payee: quote.data.payee, expiry: quote.data.expiry });
    return result({
      http_status: 402,
      quote_id: quote.data.nonce,
      price_usdc: amount,
      payee: quote.data.payee,
      expires_at: new Date(quote.data.expiry * 1000).toISOString(),
    });
  }

  async function redeem(quote: Quote, signature: string): Promise<ToolResult> {
    // Set before the call, so a thrown or unreadable answer also blocks further payments.
    undelivered = true;
    const response = await paidApi(encodePaymentProof({ quote, txSignature: signature }));
    const body = (await response.json()) as { report?: Report; error?: { code: string } };
    if (response.status !== 200 || !body.report) {
      const code = body.error?.code ?? `HTTP_${response.status}`;
      deps.emit({
        type: "error",
        code,
        message: `The payment was made, but the report was not released yet (${code}). Do not pay again: fetch it with the same payment, using the button below.`,
      });
      return refuse(`The payment ${signature} was made, but the paid API did not release the report (${code}). Do not pay again.`);
    }
    undelivered = false;
    deps.emit({ type: "report", report: body.report });
    return result({ paid: true, signature, report: body.report });
  }

  async function payQuote(quoteId: string): Promise<ToolResult> {
    const quote = quotes.get(quoteId);
    if (!quote) return refuse("Unknown quote_id. Call fetch_report first and use the quote_id it returns.");
    const before = settled.get(quoteId);
    if (before?.status === "paid") return redeem(quote, before.signature);
    if (before) return refuse(`This quote already has a payment transaction (${before.status}). It is not paid again.`);
    const blocked = paymentBlocked();
    if (blocked) return refuse(blocked);
    const outcome = await pay(new PublicKey(quote.payee), BigInt(quote.price), memoHashForNonce(quote.nonce), quote);
    if (outcome.status !== "not_sent") settled.set(quoteId, outcome);
    if (outcome.status !== "paid") return result(outcome);
    return redeem(quote, outcome.signature);
  }

  async function sendPayment(payeeText: string, amountText: string): Promise<ToolResult> {
    let payee: PublicKey;
    try {
      payee = new PublicKey(payeeText);
    } catch {
      return refuse("That is not a Solana wallet address.");
    }
    const amount = parseUsdc(amountText);
    if (!amount.ok) return refuse(amount.error);
    const blocked = paymentBlocked();
    if (blocked) return refuse(blocked);
    // A fresh memo per direct payment; it only has to be unique.
    const memoHash = Uint8Array.from(createHash("sha256").update("leashpay-direct:").update(randomBytes(32)).digest());
    return result(await pay(payee, amount.value, memoHash));
  }

  /** Runs one tool call. Model input is validated here; a bad call is reported back, not executed. */
  async function run(name: string, input: unknown): Promise<ToolResult> {
    if (!Object.hasOwn(inputs, name)) return refuse(`There is no tool called ${name.slice(0, 64)}.`);
    const parsed = inputs[name as keyof typeof inputs].safeParse(input);
    if (!parsed.success) return refuse(`Invalid input for ${name}.`);
    const data = parsed.data as { quote_id?: string; payee?: string; amount_usdc?: string };
    deps.emit({ type: "tool", name, detail: name === "send_payment" ? `${data.amount_usdc} USDC to ${data.payee}` : "" });
    if (name === "fetch_report") return fetchReport();
    if (name === "pay_quote") return payQuote(data.quote_id!);
    return sendPayment(data.payee!, data.amount_usdc!);
  }

  return { run };
}
