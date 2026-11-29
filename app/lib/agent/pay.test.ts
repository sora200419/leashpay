// The agent's only signing path. RPC answers are the ones devnet gave on 2026-11-29.
import { utils } from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { type Connection, Keypair, type VersionedTransaction } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getProgram } from "../leashpay/client";
import { receiptAddress, vaultAddress } from "../leashpay/pda";
import { rejectionReason, sendAgentPayment } from "./pay";

const AGENT = Keypair.generate();
const request = {
  owner: Keypair.generate().publicKey,
  mint: Keypair.generate().publicKey,
  payee: Keypair.generate().publicKey,
  amount: BigInt(2_000_000),
  memoHash: new Uint8Array(32).fill(7),
};

const PAYEE_NOT_ALLOWED_LOGS = [
  "Program HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg invoke [1]",
  "Program log: AnchorError thrown in programs/leash_vault/src/instructions/agent_pay.rs:56. Error Code: PayeeNotAllowed. Error Number: 6002. Error Message: Payee is not on the vault's allowlist.",
  "Program HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg failed: custom program error: 0x1772",
];
const REPLAY_LOGS = [
  "Allocate: account Address { address: 5Te717V57H5cwTym1KhnpAkS9aJg2iiHiU1NCg2o4QUA, base: None } already in use",
  "Program 11111111111111111111111111111111 failed: custom program error: 0x0",
  "Program HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg failed: custom program error: 0x0",
];

function fakeRpc(options: {
  simErr?: unknown;
  logs?: string[];
  confirm?: () => Promise<unknown>;
  status?: () => Promise<unknown>;
  send?: () => Promise<string>;
  blockhash?: () => Promise<unknown>;
}) {
  const sent: { transaction: Uint8Array; options: unknown }[] = [];
  const simulated: VersionedTransaction[] = [];
  const connection = {
    getLatestBlockhash:
      options.blockhash ?? (async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 10 })),
    simulateTransaction: async (tx: VersionedTransaction) => {
      simulated.push(tx);
      return { value: { err: options.simErr ?? null, logs: options.logs ?? [] } };
    },
    sendRawTransaction: async (transaction: Uint8Array, sendOptions: unknown) => {
      sent.push({ transaction, options: sendOptions });
      return options.send ? options.send() : "ignored";
    },
    confirmTransaction: options.confirm ?? (async () => ({ value: { err: null } })),
    getSignatureStatus: options.status ?? (async () => ({ value: null })),
  } as unknown as Connection;
  return { connection, sent, simulated };
}

const run = (rpc: ReturnType<typeof fakeRpc>, onSent?: (s: string) => void) =>
  sendAgentPayment(
    { connection: rpc.connection, program: getProgram(rpc.connection), agent: AGENT, confirmDeadlineMs: 50, onSent },
    request,
  );

const rejected = (code: number, logs: string[] = []) => {
  const err = { InstructionError: [1, { Custom: code }] };
  return fakeRpc({ simErr: err, logs, confirm: async () => ({ value: { err } }) });
};

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("sendAgentPayment", () => {
  it("signs one transaction: create the payee account if missing, then agent_pay, and reports the receipt", async () => {
    const rpc = fakeRpc({});
    const onSent = vi.fn();
    const outcome = await run(rpc, onSent);
    const receipt = receiptAddress(vaultAddress(request.owner), request.memoHash).toBase58();
    expect(outcome).toMatchObject({ status: "paid", receipt });

    const message = rpc.simulated[0].message;
    const programs = message.compiledInstructions.map((ix) => message.staticAccountKeys[ix.programIdIndex].toBase58());
    expect(programs).toEqual([ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), getProgram(rpc.connection).programId.toBase58()]);
    expect(message.header.numRequiredSignatures).toBe(1);
    expect(message.staticAccountKeys[0].equals(AGENT.publicKey)).toBe(true);

    const signature = utils.bytes.bs58.encode(Buffer.from(rpc.simulated[0].signatures[0]));
    expect(outcome).toMatchObject({ signature });
    expect(onSent).toHaveBeenCalledWith(signature);
  });

  it("still sends a payment the program rejects, so the rejection is on-chain, and names the error", async () => {
    const rpc = rejected(6002, PAYEE_NOT_ALLOWED_LOGS);
    const outcome = await run(rpc);
    expect(rpc.sent).toHaveLength(1);
    expect(rpc.sent[0].options).toMatchObject({ skipPreflight: true });
    expect(outcome).toMatchObject({
      status: "rejected",
      errorName: "PayeeNotAllowed",
      message: "Payee is not on the vault's allowlist",
      signature: expect.any(String),
    });
  });

  it.each([
    [6000, "VaultPaused"],
    [6003, "ExceedsPerTxLimit"],
    [6004, "ExceedsDailyLimit"],
  ])("names program error %i as %s", async (code, errorName) => {
    expect(await run(rejected(code))).toMatchObject({ status: "rejected", errorName });
  });

  it("does not send when the transaction could never be recorded (agent without SOL)", async () => {
    const rpc = fakeRpc({ simErr: "InvalidAccountForFee" });
    const outcome = await run(rpc);
    expect(outcome.status).toBe("not_sent");
    expect(rpc.sent).toHaveLength(0);
  });

  it("does not send when the RPC fails before sending", async () => {
    const rpc = fakeRpc({ blockhash: async () => Promise.reject(new Error("fetch failed")) });
    expect((await run(rpc)).status).toBe("not_sent");
    expect(rpc.sent).toHaveLength(0);
  });

  it("reports an unreadable confirmation as unknown with the signature, never as failed", async () => {
    const rpc = fakeRpc({ confirm: () => new Promise(() => {}) });
    const onSent = vi.fn();
    const outcome = await run(rpc, onSent);
    expect(outcome).toMatchObject({ status: "unknown", signature: onSent.mock.calls[0][0] });
    expect(outcome.status === "unknown" && outcome.message).toMatch(/do not pay again/);
  });

  it("reports the signature before sending, so a send that never returns does not hide it", async () => {
    const rpc = fakeRpc({ send: () => new Promise(() => {}) });
    const onSent = vi.fn();
    void run(rpc, onSent);
    await vi.waitFor(() => expect(rpc.sent).toHaveLength(1));
    expect(onSent).toHaveBeenCalledWith(utils.bytes.bs58.encode(Buffer.from(rpc.simulated[0].signatures[0])));
  });

  it("names the demo agent, not the owner, when the agent has no SOL", async () => {
    const outcome = await run(fakeRpc({ simErr: "InvalidAccountForFee" }));
    expect(outcome.status === "not_sent" && outcome.message).toMatch(/demo agent.*devnet SOL/);
  });

  it("names an underfunded vault from the token program failure", () => {
    const logs = ["Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA failed: custom program error: 0x1"];
    expect(rejectionReason({ InstructionError: [1, { Custom: 1 }] }, logs)).toEqual({
      errorName: "InsufficientFunds",
      message: "Not enough USDC in the source account.",
    });
  });

  it("looks the signature up when sending throws: it may have arrived", async () => {
    const send = async () => Promise.reject(new Error("socket hang up"));
    const confirm = async () => Promise.reject(new Error("block height exceeded"));
    const landed = fakeRpc({ send, confirm, status: async () => ({ value: { confirmationStatus: "confirmed", err: null } }) });
    expect((await run(landed)).status).toBe("paid");
    const missing = fakeRpc({ send, confirm });
    expect((await run(missing)).status).toBe("unknown");
  });
});

describe("rejectionReason", () => {
  it("recognises a second payment of the same memo from the real devnet log", () => {
    expect(rejectionReason({ InstructionError: [1, { Custom: 0 }] }, REPLAY_LOGS)).toEqual({
      errorName: "AlreadyPaid",
      message: "This was already paid: its receipt exists on-chain.",
    });
  });

  it("keeps a non-custom instruction error readable", () => {
    expect(rejectionReason({ InstructionError: [1, "ProgramFailedToComplete"] }, []).errorName).toBe("ProgramFailedToComplete");
  });
});
