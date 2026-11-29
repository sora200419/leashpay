// The 402 flow of the paid report API. No proof → 402 with a signed quote; a proof → the data, only
// after the payment is checked on-chain. Stateless: re-presenting the same quote and payment before the
// quote expires returns the data again (the payer's own redelivery, e.g. after a lost reply).
import { apiError } from "../errors";
import { decodePaymentProof, hasValidSignature, issueQuote } from "./quote";
import { demoReport } from "./report";
import { type ChainReader, verifyPayment } from "./verify";

export const PAYMENT_HEADER = "x-payment";

export interface PaidApiDeps extends ChainReader {
  /** Wallet that receives payments. */
  payee: string;
  mint: string;
  hmacSecret: string;
  /** Unix milliseconds. */
  now: () => number;
}

export async function handleReportRequest(request: Request, deps: PaidApiDeps): Promise<Response> {
  const nowSec = Math.floor(deps.now() / 1000);
  const header = request.headers.get(PAYMENT_HEADER);
  if (header === null) {
    const quote = issueQuote({ payee: deps.payee, mint: deps.mint, nowSec }, deps.hmacSecret);
    return apiError("PAYMENT_REQUIRED", undefined, { quote });
  }

  const proof = decodePaymentProof(header);
  if (!proof) return apiError("INVALID_PAYMENT");
  const { quote, txSignature } = proof;
  // The HMAC covers the resource, and this server only signs quotes for this one.
  if (!hasValidSignature(quote, deps.hmacSecret)) return apiError("INVALID_QUOTE");
  if (nowSec >= quote.expiry) return apiError("QUOTE_EXPIRED");

  const result = await verifyPayment(deps, quote, txSignature);
  if (!result.ok) return apiError(result.error);

  return Response.json({
    report: demoReport(deps.now()),
    payment: { txSignature, receipt: result.receipt, amount: result.amount.toString() },
  });
}
