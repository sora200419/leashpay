// The tool layer against the real paid API handler and a fake chain. Fixed clock.
import { Keypair } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleReportRequest } from "../paid-api/handler";
import { memoHashForNonce } from "../paid-api/quote";
import { fakeChain, fakeSignature } from "../testing/fake-chain";
import type { AgentEvent } from "./events";
import type { AgentPaymentRequest, PaymentOutcome } from "./pay";
import { createToolRunner, PAYMENT_CUTOFF_MS } from "./tools";

const NOW = 1_800_000_000_000;
const AGENT = Keypair.generate().publicKey;
const OWNER = Keypair.generate().publicKey;
const MINT = Keypair.generate().publicKey;
const PAYEE = Keypair.generate().publicKey;
const STRANGER = Keypair.generate().publicKey.toBase58();

let chain: ReturnType<typeof fakeChain>;
let now: number;
let events: AgentEvent[];
let payments: AgentPaymentRequest[];
let nextOutcome: (signature: string) => PaymentOutcome;

const paidApiDeps = () => ({
  connection: chain.connection,
  program: chain.program,
  retryDelayMs: 0,
  payee: PAYEE.toBase58(),
  mint: MINT.toBase58(),
  hmacSecret: "unit-test-quote-secret-0123456789abcdef",
  now: () => now,
});

function tools({ paidApiThrows, cancelled }: { paidApiThrows?: () => boolean; cancelled?: () => boolean } = {}) {
  return createToolRunner({
    owner: OWNER,
    mint: MINT,
    now: () => now,
    cancelled,
    emit: (event) => events.push(event),
    paidApi: async (request) => {
      if (paidApiThrows?.()) throw new Error("paid API unreachable");
      return handleReportRequest(request, paidApiDeps());
    },
    pay: async (payment, onSent) => {
      payments.push(payment);
      const signature = fakeSignature(payments.length);
      onSent(signature);
      const outcome = nextOutcome(signature);
      if (outcome.status === "paid") await chain.addPayment(signature, { ...payment, agent: AGENT });
      return outcome;
    },
  });
}

const paid = (signature: string): PaymentOutcome => ({ status: "paid", signature, receipt: "r" });
const of = <T extends AgentEvent["type"]>(type: T) => events.filter((e) => e.type === type) as Extract<AgentEvent, { type: T }>[];

async function quoteId(runner: ReturnType<typeof tools>): Promise<string> {
  const res = await runner.run("fetch_report", {});
  return (JSON.parse(res.content) as { quote_id: string }).quote_id;
}
const send = (runner: ReturnType<typeof tools>, payee = STRANGER, amount_usdc = "1") =>
  runner.run("send_payment", { payee, amount_usdc });

beforeEach(() => {
  chain = fakeChain();
  now = NOW;
  events = [];
  payments = [];
  nextOutcome = paid;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("agent tools: paid report", () => {
  it("gets the 402 quote, pays exactly it with memo = hash(nonce), and returns the released report", async () => {
    const runner = tools();
    const id = await quoteId(runner);
    expect(of("quote")[0]).toMatchObject({ amount: "2000000", payee: PAYEE.toBase58() });

    const res = await runner.run("pay_quote", { quote_id: id });
    expect(res.isError).toBeUndefined();
    expect(JSON.parse(res.content)).toMatchObject({ paid: true });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ owner: OWNER, mint: MINT, amount: BigInt(2_000_000) });
    expect(payments[0].payee.equals(PAYEE)).toBe(true);
    expect(payments[0].memoHash).toEqual(memoHashForNonce(id));
    expect(events.map((e) => e.type)).toEqual(["tool", "quote", "tool", "sent", "payment", "report"]);
  });

  it("never pays the same quote twice: asking again only re-fetches with the first payment", async () => {
    const runner = tools();
    const id = await quoteId(runner);
    await runner.run("pay_quote", { quote_id: id });
    const again = await runner.run("pay_quote", { quote_id: id });
    expect(payments).toHaveLength(1);
    expect(JSON.parse(again.content)).toMatchObject({ paid: true, signature: fakeSignature(1) });
  });

  it("does not retry a rejected quote and releases no report", async () => {
    nextOutcome = (signature) => ({ status: "rejected", signature, errorName: "VaultPaused", message: "paused" });
    const runner = tools();
    const id = await quoteId(runner);
    const first = await runner.run("pay_quote", { quote_id: id });
    expect(JSON.parse(first.content)).toMatchObject({ status: "rejected", errorName: "VaultPaused" });
    expect((await runner.run("pay_quote", { quote_id: id })).isError).toBe(true);
    expect(payments).toHaveLength(1);
    expect(of("report")).toHaveLength(0);
  });

  it("refuses a quote id the server did not issue in this run", async () => {
    const res = await tools().run("pay_quote", { quote_id: "0".repeat(32) });
    expect(res.isError).toBe(true);
    expect(payments).toHaveLength(0);
  });

  it("refuses model input that tries to set the amount or payee of a quote", async () => {
    const runner = tools();
    const id = await quoteId(runner);
    const res = await runner.run("pay_quote", { quote_id: id, amount_usdc: "0.01", payee: STRANGER });
    expect(res.isError).toBe(true);
    expect(payments).toHaveLength(0);
  });

  it("says not to pay again when the payment landed but the report was not released", async () => {
    const runner = tools();
    const id = await quoteId(runner);
    nextOutcome = (signature) => ({ status: "paid", signature, receipt: "r" });
    chain.connection.getTransaction = (async () => null) as typeof chain.connection.getTransaction;
    const res = await runner.run("pay_quote", { quote_id: id });
    expect(res.content).toMatch(/PAYMENT_NOT_FOUND.*Do not pay again/);
    expect(of("error")[0].code).toBe("PAYMENT_NOT_FOUND");
  });
});

describe("agent tools: paid but not delivered", () => {
  it("blocks every further payment, says not to pay again and hands over a proof that redeems the report", async () => {
    const runner = tools();
    const id = await quoteId(runner);
    const read = chain.connection.getTransaction;
    chain.connection.getTransaction = (async () => null) as typeof chain.connection.getTransaction;
    await runner.run("pay_quote", { quote_id: id });

    const message = of("error")[0].message;
    expect(message).toMatch(/Do not pay again/);
    expect(message).not.toMatch(/Retry/);

    const second = await quoteId(runner);
    expect((await runner.run("pay_quote", { quote_id: second })).content).toMatch(/not delivered/);
    expect((await send(runner)).isError).toBe(true);
    expect(payments).toHaveLength(1);

    chain.connection.getTransaction = read;
    const res = await handleReportRequest(
      new Request("http://paid-api.internal/api/report", { headers: { "x-payment": of("sent")[0].proof! } }),
      paidApiDeps(),
    );
    expect(res.status).toBe(200);
  });

  it("also blocks further payments when reading the report throws", async () => {
    let broken = false;
    const runner = tools({ paidApiThrows: () => broken });
    const id = await quoteId(runner);
    broken = true;
    await expect(runner.run("pay_quote", { quote_id: id })).rejects.toThrow();
    expect((await send(runner)).isError).toBe(true);
    expect(payments).toHaveLength(1);
  });

  it("starts no payment once the browser has gone away", async () => {
    const runner = tools({ cancelled: () => true });
    expect((await send(runner)).isError).toBe(true);
    expect(payments).toHaveLength(0);
  });
});

describe("agent tools: payment limits per run", () => {
  it("sends a direct payment with a fresh memo each time", async () => {
    const runner = tools();
    await send(runner, STRANGER, "50");
    await send(runner, STRANGER, "50");
    expect(payments[0]).toMatchObject({ amount: BigInt(50_000_000) });
    expect(payments[0].payee.toBase58()).toBe(STRANGER);
    expect(payments[0].memoHash).not.toEqual(payments[1].memoHash);
  });

  it("refuses an ambiguous amount, a bad address and an unknown tool without paying", async () => {
    const runner = tools();
    expect((await send(runner, STRANGER, "4,500")).isError).toBe(true);
    expect((await send(runner, "not-an-address", "1")).isError).toBe(true);
    expect((await runner.run("withdraw", {})).isError).toBe(true);
    expect((await runner.run("toString", {})).isError).toBe(true);
    expect(payments).toHaveLength(0);
  });

  it("sends at most two payment transactions in one run", async () => {
    const runner = tools();
    await send(runner);
    await send(runner);
    expect((await send(runner)).isError).toBe(true);
    expect(payments).toHaveLength(2);
  });

  it("does not count a payment that was never sent", async () => {
    nextOutcome = () => ({ status: "not_sent", message: "no SOL" });
    const runner = tools();
    for (let i = 0; i < 3; i++) await send(runner);
    expect(payments).toHaveLength(3);
  });

  it("stops all further payments after an unknown outcome", async () => {
    nextOutcome = (signature) => ({ status: "unknown", signature, message: "?" });
    const runner = tools();
    await send(runner);
    expect((await send(runner)).content).toMatch(/unknown outcome/);
    expect(payments).toHaveLength(1);
  });

  it("treats a thrown payment as unknown, keeps its signature and stops paying", async () => {
    nextOutcome = () => {
      throw new Error("boom");
    };
    const runner = tools();
    const res = await send(runner);
    expect(JSON.parse(res.content)).toMatchObject({ status: "unknown", signature: fakeSignature(1) });
    expect((await send(runner)).isError).toBe(true);
    expect(payments).toHaveLength(1);
  });

  it("starts no payment once the run is too old to see it confirmed", async () => {
    const runner = tools();
    now = NOW + PAYMENT_CUTOFF_MS + 1;
    expect((await send(runner)).isError).toBe(true);
    expect(payments).toHaveLength(0);
  });
});
