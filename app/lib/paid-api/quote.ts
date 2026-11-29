// Payment quotes of the paid API: stateless, signed with HMAC-SHA256, bound to one payment by
// memo_hash = sha256(nonce) (the seed of the on-chain receipt, so one quote can be paid once per vault).
// Server only (node:crypto).
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { z } from "zod";

export const REPORT_RESOURCE = "/api/report";
/** 2 USDC in minor units (6 decimals). */
export const REPORT_PRICE = BigInt(2_000_000);
export const QUOTE_TTL_SECONDS = 600;

const address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);

export const quoteSchema = z.strictObject({
  resource: z.string().max(64),
  nonce: z.string().regex(/^[0-9a-f]{32}$/),
  /** Minor units as a decimal string (u64 does not fit a JSON number). */
  price: z.string().regex(/^[1-9]\d{0,19}$/),
  payee: address,
  mint: address,
  /** Unix seconds; the quote is refused from this moment on. */
  expiry: z.number().int().positive(),
  signature: z.string().regex(/^[0-9a-f]{64}$/),
});
export type Quote = z.infer<typeof quoteSchema>;

export const paymentProofSchema = z.strictObject({
  quote: quoteSchema,
  /** Signature of the payment transaction (base58). */
  txSignature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/),
});
export type PaymentProof = z.infer<typeof paymentProofSchema>;

function hmac(quote: Omit<Quote, "signature">, secret: string): Buffer {
  // A JSON array keeps the field boundaries unambiguous.
  const canonical = JSON.stringify([
    "leashpay-quote-v1",
    quote.resource,
    quote.nonce,
    quote.price,
    quote.payee,
    quote.mint,
    quote.expiry,
  ]);
  return createHmac("sha256", secret).update(canonical).digest();
}

export function issueQuote(
  { payee, mint, nowSec }: { payee: string; mint: string; nowSec: number },
  secret: string,
): Quote {
  const unsigned = {
    resource: REPORT_RESOURCE,
    nonce: randomBytes(16).toString("hex"),
    price: REPORT_PRICE.toString(),
    payee,
    mint,
    expiry: nowSec + QUOTE_TTL_SECONDS,
  };
  return { ...unsigned, signature: hmac(unsigned, secret).toString("hex") };
}

/** True only if this server signed exactly these field values. */
export function hasValidSignature(quote: Quote, secret: string): boolean {
  const given = Buffer.from(quote.signature, "hex");
  const expected = hmac(quote, secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The 32 bytes the agent passes to `agent_pay` for this quote. */
export function memoHashForNonce(nonce: string): Uint8Array {
  return Uint8Array.from(createHash("sha256").update(nonce, "utf8").digest());
}

export function encodePaymentProof(proof: PaymentProof): string {
  return Buffer.from(JSON.stringify(proof), "utf8").toString("base64url");
}

/** `null` when the header is not base64url JSON of the expected shape. */
export function decodePaymentProof(header: string): PaymentProof | null {
  if (header.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(header)) return null;
  try {
    const parsed = paymentProofSchema.safeParse(JSON.parse(Buffer.from(header, "base64url").toString("utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // not JSON
  }
}
