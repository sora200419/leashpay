// Checks a payment against a quote by re-reading the chain. Nothing from the client is trusted except
// the transaction signature (a pointer) and the HMAC-checked quote. The PaymentMade event is not used:
// RPCs can truncate program logs. Instead: the successful transaction's agent_pay instruction (program,
// amount, memo_hash, mint, receipt account) and the Receipt account the program wrote (payee).
import { type Connection, PublicKey } from "@solana/web3.js";

import type { LeashProgram } from "../leashpay/client";
import { sanitize } from "../leashpay/errors";
import idl from "../leashpay/leash_vault.json";
import { receiptAddress } from "../leashpay/pda";
import { memoHashForNonce, type Quote } from "./quote";

export type VerifyError =
  | "PAYMENT_NOT_FOUND"
  | "PAYMENT_FAILED"
  | "NOT_A_PAYMENT"
  | "WRONG_QUOTE"
  | "WRONG_AMOUNT"
  | "WRONG_MINT"
  | "WRONG_PAYEE"
  | "WRONG_RECEIPT"
  | "RECEIPT_NOT_FOUND"
  | "RPC_UNAVAILABLE";

export type VerifyResult =
  | { ok: true; receipt: string; vault: string; amount: bigint }
  | { ok: false; error: VerifyError };

export interface ChainReader {
  connection: Pick<Connection, "getTransaction">;
  program: LeashProgram;
  /** Delay between retries of a "not found" read (load-balanced RPCs can lag). */
  retryDelayMs?: number;
}

const AGENT_PAY = idl.instructions.find((ix) => ix.name === "agent_pay")!;
const ACCOUNT = Object.fromEntries(AGENT_PAY.accounts.map((a, i) => [a.name, i]));
const DATA_LENGTH = 8 + 8 + 32; // discriminator, amount (u64 LE), memo_hash
const READ_ATTEMPTS = 4;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a.length === b.length && Array.from(a).every((v, i) => v === b[i]);

async function readWithRetry<T>(read: () => Promise<T | null>, delayMs: number): Promise<T | null> {
  for (let attempt = 1; ; attempt++) {
    const value = await read();
    if (value !== null || attempt >= READ_ATTEMPTS) return value;
    await sleep(delayMs);
  }
}

export async function verifyPayment(
  { connection, program, retryDelayMs = 1500 }: ChainReader,
  quote: Quote,
  txSignature: string,
): Promise<VerifyResult> {
  const fail = (error: VerifyError): VerifyResult => ({ ok: false, error });
  try {
    const tx = await readWithRetry(
      () => connection.getTransaction(txSignature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }),
      retryDelayMs,
    );
    if (!tx) return fail("PAYMENT_NOT_FOUND");
    if (!tx.meta || tx.meta.err) return fail("PAYMENT_FAILED");

    const message = tx.transaction.message;
    const keys = message.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses });
    const memoHash = memoHashForNonce(quote.nonce);

    // Top-level instructions only, of our program, with the agent_pay discriminator.
    const payments = message.compiledInstructions.filter(
      (ix) =>
        keys.get(ix.programIdIndex)?.equals(program.programId) &&
        ix.data.length === DATA_LENGTH &&
        sameBytes(ix.data.slice(0, 8), AGENT_PAY.discriminator),
    );
    if (payments.length === 0) return fail("NOT_A_PAYMENT");
    const payment = payments.find((ix) => sameBytes(ix.data.slice(16, 48), memoHash));
    if (!payment) return fail("WRONG_QUOTE");

    const data = Buffer.from(payment.data);
    const amount = data.readBigUInt64LE(8);
    if (amount !== BigInt(quote.price)) return fail("WRONG_AMOUNT");

    const account = (name: string) => keys.get(payment.accountKeyIndexes[ACCOUNT[name]]);
    const vault = account("vault");
    const mint = account("mint");
    const receiptKey = account("receipt");
    if (!vault || !mint || !receiptKey) return fail("NOT_A_PAYMENT");
    // The program enforces that the vault and the payee token account both use this mint.
    if (!mint.equals(new PublicKey(quote.mint))) return fail("WRONG_MINT");
    const expectedReceipt = receiptAddress(vault, memoHash, program.programId);
    if (!receiptKey.equals(expectedReceipt)) return fail("WRONG_RECEIPT");

    const receipt = await readWithRetry(
      () => program.account.receipt.fetchNullable(expectedReceipt, "confirmed"),
      retryDelayMs,
    );
    if (!receipt) return fail("RECEIPT_NOT_FOUND");
    // The receipt's address already fixes vault and memo_hash; the payee is what only it records.
    if (!receipt.payee.equals(new PublicKey(quote.payee))) return fail("WRONG_PAYEE");

    return { ok: true, receipt: expectedReceipt.toBase58(), vault: vault.toBase58(), amount };
  } catch (err) {
    console.error("verifyPayment:", sanitize(err));
    return fail("RPC_UNAVAILABLE");
  }
}
