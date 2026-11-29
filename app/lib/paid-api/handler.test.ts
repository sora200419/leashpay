// The 402 flow against a fake chain holding real agent_pay transactions. Fixed clock.
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type AgentPayment, agentPayInstructions } from "../leashpay/client";
import { vaultAddress } from "../leashpay/pda";
import { fakeChain, fakeSignature } from "../testing/fake-chain";
import { handleReportRequest, type PaidApiDeps, PAYMENT_HEADER } from "./handler";
import { encodePaymentProof, memoHashForNonce, type PaymentProof, type Quote, QUOTE_TTL_SECONDS } from "./quote";

const NOW_MS = 1_800_000_000_000;
const NOW_SEC = NOW_MS / 1000;
const SECRET = "unit-test-quote-secret-0123456789abcdef";
const PAYEE = Keypair.generate().publicKey;
const MINT = Keypair.generate().publicKey;
const OWNER = Keypair.generate().publicKey;
const AGENT = Keypair.generate().publicKey;

let chain: ReturnType<typeof fakeChain>;
let now: number;

const deps = (): PaidApiDeps => ({
  connection: chain.connection,
  program: chain.program,
  retryDelayMs: 0,
  payee: PAYEE.toBase58(),
  mint: MINT.toBase58(),
  hmacSecret: SECRET,
  now: () => now,
});

const call = (header?: string) =>
  handleReportRequest(
    new Request("http://paid-api.test/api/report", header === undefined ? {} : { headers: { [PAYMENT_HEADER]: header } }),
    deps(),
  );

async function requestQuote(): Promise<Quote> {
  const res = await call();
  expect(res.status).toBe(402);
  return ((await res.json()) as { quote: Quote }).quote;
}

const paymentFor = (quote: Quote, over: Partial<AgentPayment> = {}): AgentPayment => ({
  agent: AGENT,
  owner: OWNER,
  mint: new PublicKey(quote.mint),
  payee: new PublicKey(quote.payee),
  amount: BigInt(quote.price),
  memoHash: memoHashForNonce(quote.nonce),
  ...over,
});

/** Sends the proof and returns [status, error code]. */
async function redeem(proof: PaymentProof): Promise<[number, string | undefined]> {
  const res = await call(encodePaymentProof(proof));
  const body = (await res.json()) as { error?: { code: string } };
  return [res.status, body.error?.code];
}

/** A quote plus a recorded payment that differs from it by `over`. */
async function paid(over: Partial<AgentPayment> = {}, options: { err?: unknown } = {}): Promise<PaymentProof> {
  const quote = await requestQuote();
  const txSignature = fakeSignature(1);
  await chain.addPayment(txSignature, paymentFor(quote, over), options);
  return { quote, txSignature };
}

/** The real agent_pay instruction for a quote, for tests that tamper with it. */
async function realInstruction(quote: Quote) {
  const [, instruction] = await agentPayInstructions(chain.program, paymentFor(quote));
  await chain.addReceipt({ ...paymentFor(quote), vault: vaultAddress(OWNER) });
  return instruction;
}

beforeEach(() => {
  chain = fakeChain();
  now = NOW_MS;
});
afterEach(() => vi.restoreAllMocks());

describe("paid API without a payment", () => {
  it("answers 402 with a signed quote for 2 USDC to the configured payee", async () => {
    const res = await call();
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error.code).toBe("PAYMENT_REQUIRED");
    expect(body.report).toBeUndefined();
    expect(body.quote).toMatchObject({
      resource: "/api/report",
      price: "2000000",
      payee: PAYEE.toBase58(),
      mint: MINT.toBase58(),
      expiry: NOW_SEC + QUOTE_TTL_SECONDS,
    });
    expect((await requestQuote()).nonce).not.toBe(body.quote.nonce);
  });

  it("refuses a header that is not a payment proof", async () => {
    const headers = ["", "!!!", Buffer.from("not json").toString("base64url"), Buffer.from("{}").toString("base64url"), "a".repeat(3000)];
    for (const header of headers) {
      const res = await call(header);
      expect([res.status, (await res.json()).error.code]).toEqual([400, "INVALID_PAYMENT"]);
    }
  });
});

describe("paid API with a payment", () => {
  it("returns the report and the receipt once the payment is on-chain", async () => {
    const proof = await paid();
    const res = await call(encodePaymentProof(proof));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.report.notice).toMatch(/Not real market data/);
    expect(body.payment).toMatchObject({ txSignature: proof.txSignature, amount: "2000000" });
    expect(body.payment.receipt).toEqual(expect.any(String));
  });

  it("refuses an oversized header even when it would otherwise decode to a real proof", async () => {
    const proof = await paid();
    const padded = Buffer.from(JSON.stringify(proof) + " ".repeat(2000)).toString("base64url");
    const res = await call(padded);
    expect([res.status, (await res.json()).error.code]).toEqual([400, "INVALID_PAYMENT"]);
  });

  it("does not let a payment for one quote unlock another", async () => {
    const { txSignature } = await paid();
    const other = await requestQuote();
    expect(await redeem({ quote: other, txSignature })).toEqual([402, "WRONG_QUOTE"]);
  });

  it("refuses a quote with any field changed after signing", async () => {
    const { quote, txSignature } = await paid();
    const changes: Partial<Quote>[] = [
      { price: "1" },
      { payee: Keypair.generate().publicKey.toBase58() },
      { mint: Keypair.generate().publicKey.toBase58() },
      { expiry: quote.expiry + 3600 },
      { nonce: "0".repeat(32) },
      { resource: "/api/other" },
    ];
    for (const change of changes) {
      expect(await redeem({ quote: { ...quote, ...change }, txSignature })).toEqual([403, "INVALID_QUOTE"]);
    }
  });

  it("refuses a quote signed with another secret, before reading the chain", async () => {
    const res = await handleReportRequest(new Request("http://paid-api.test/api/report"), {
      ...deps(),
      hmacSecret: "attacker-secret-0123456789abcdef-xyz",
    });
    const forged = ((await res.json()) as { quote: Quote }).quote;
    await chain.addPayment(fakeSignature(2), paymentFor(forged));
    expect(await redeem({ quote: forged, txSignature: fakeSignature(2) })).toEqual([403, "INVALID_QUOTE"]);
    expect(chain.calls.getTransaction).toBe(0);
  });

  it("accepts a quote one second before expiry and refuses it at expiry", async () => {
    const proof = await paid();
    now = (proof.quote.expiry - 1) * 1000;
    expect((await redeem(proof))[0]).toBe(200);
    now = proof.quote.expiry * 1000;
    expect(await redeem(proof)).toEqual([402, "QUOTE_EXPIRED"]);
  });

  it("gives the same quote and payment the report again until the quote expires (redelivery)", async () => {
    const proof = await paid();
    expect((await redeem(proof))[0]).toBe(200);
    expect((await redeem(proof))[0]).toBe(200);
    now = proof.quote.expiry * 1000;
    expect(await redeem(proof)).toEqual([402, "QUOTE_EXPIRED"]);
  });

  it("refuses an agent_pay with the wrong data length or missing accounts", async () => {
    const quote = await requestQuote();
    const real = await realInstruction(quote);
    const variants = [
      new TransactionInstruction({
        programId: real.programId,
        keys: real.keys,
        data: Buffer.concat([real.data, Buffer.alloc(1)]),
      }),
      new TransactionInstruction({ programId: real.programId, keys: real.keys.slice(0, 2), data: real.data }),
    ];
    for (const [i, variant] of variants.entries()) {
      chain.addTransaction(fakeSignature(20 + i), AGENT, [variant]);
      expect(await redeem({ quote, txSignature: fakeSignature(20 + i) })).toEqual([402, "NOT_A_PAYMENT"]);
    }
  });

  it("refuses a payment of the wrong amount", async () => {
    expect(await redeem(await paid({ amount: BigInt(1_999_999) }))).toEqual([402, "WRONG_AMOUNT"]);
  });

  it("refuses a payment to another wallet", async () => {
    expect(await redeem(await paid({ payee: Keypair.generate().publicKey }))).toEqual([402, "WRONG_PAYEE"]);
  });

  it("refuses a payment in another token", async () => {
    expect(await redeem(await paid({ mint: Keypair.generate().publicKey }))).toEqual([402, "WRONG_MINT"]);
  });

  it("refuses a transaction that failed on-chain", async () => {
    const proof = await paid({}, { err: { InstructionError: [1, { Custom: 6002 }] } });
    expect(await redeem(proof)).toEqual([402, "PAYMENT_FAILED"]);
  });

  it("refuses a look-alike instruction of another program", async () => {
    const quote = await requestQuote();
    const real = await realInstruction(quote);
    const fake = new TransactionInstruction({ programId: SystemProgram.programId, keys: real.keys, data: real.data });
    chain.addTransaction(fakeSignature(3), AGENT, [fake]);
    expect(await redeem({ quote, txSignature: fakeSignature(3) })).toEqual([402, "NOT_A_PAYMENT"]);
  });

  it("refuses another instruction of the vault program", async () => {
    const quote = await requestQuote();
    const real = await realInstruction(quote);
    const data = Buffer.from(real.data);
    data[0] ^= 1; // not the agent_pay discriminator
    chain.addTransaction(fakeSignature(4), AGENT, [
      new TransactionInstruction({ programId: real.programId, keys: real.keys, data }),
    ]);
    expect(await redeem({ quote, txSignature: fakeSignature(4) })).toEqual([402, "NOT_A_PAYMENT"]);
  });

  it("refuses an agent_pay whose receipt account is not the one for this vault and quote", async () => {
    const quote = await requestQuote();
    const real = await realInstruction(quote);
    const keys = real.keys.map((k, i) => (i === 5 ? { ...k, pubkey: Keypair.generate().publicKey } : k));
    chain.addTransaction(fakeSignature(5), AGENT, [
      new TransactionInstruction({ programId: real.programId, keys, data: real.data }),
    ]);
    expect(await redeem({ quote, txSignature: fakeSignature(5) })).toEqual([402, "WRONG_RECEIPT"]);
  });

  it("says retry when the transaction or its receipt cannot be read, and survives a lagging node", async () => {
    const quote = await requestQuote();
    expect(await redeem({ quote, txSignature: fakeSignature(9) })).toEqual([402, "PAYMENT_NOT_FOUND"]);
    expect(chain.calls.getTransaction).toBe(4);

    await chain.addPayment(fakeSignature(6), paymentFor(quote), { noReceipt: true });
    expect(await redeem({ quote, txSignature: fakeSignature(6) })).toEqual([503, "RECEIPT_NOT_FOUND"]);

    await chain.addReceipt({ ...paymentFor(quote), vault: vaultAddress(OWNER) });
    chain.stale.transaction = 2;
    chain.stale.account = 2;
    expect((await redeem({ quote, txSignature: fakeSignature(6) }))[0]).toBe(200);
  });

  it("hides RPC errors and secrets from the response", async () => {
    const proof = await paid();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    chain.connection.getTransaction = (async () => {
      throw new Error("fetch failed\nAuthorization: Bearer SECRET456");
    }) as unknown as typeof chain.connection.getTransaction;
    const res = await call(encodePaymentProof(proof));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).toContain("RPC_UNAVAILABLE");
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain(SECRET);
    expect(log.mock.calls.flat().join(" ")).not.toContain("SECRET456");
  });
});
