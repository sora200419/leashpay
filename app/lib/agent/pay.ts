// The only thing the agent key ever signs: one `agent_pay` (plus creating the payee's token account).
// A payment the program rejects is still sent (skipPreflight), so the rejection is on-chain and has an
// explorer link. Every sent payment ends as paid, rejected or unknown, never "try again".
import { utils } from "@anchor-lang/core";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  type Connection,
  type Keypair,
  type TransactionError,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import { confirmSent } from "../leashpay/chain";
import { type AgentPayment, agentPayInstructions, type LeashProgram } from "../leashpay/client";
import { describeError, sanitize } from "../leashpay/errors";
import idl from "../leashpay/leash_vault.json";
import { receiptAddress, vaultAddress } from "../leashpay/pda";

/** Kept below the route's time limit; after it the outcome is looked up once, else "unknown". */
export const AGENT_CONFIRM_DEADLINE_MS = 45_000;

export type PaymentOutcome =
  | { status: "paid"; signature: string; receipt: string }
  | { status: "rejected"; signature: string; errorName: string; message: string }
  | { status: "not_sent"; message: string }
  | { status: "unknown"; signature: string; message: string };

export type AgentPaymentRequest = Omit<AgentPayment, "agent">;

export interface PayDeps {
  connection: Connection;
  program: LeashProgram;
  agent: Keypair;
  confirmDeadlineMs?: number;
  /** Called just before the transaction is sent, so its signature is never lost to a later failure. */
  onSent?: (signature: string) => void;
}

const isInstructionError = (err: TransactionError): err is { InstructionError: [number, unknown] } =>
  typeof err === "object" && err !== null && "InstructionError" in err;

/** Why a transaction could not even be recorded. The fee payer is the demo agent, not the owner. */
function notSentReason(err: TransactionError): string {
  const text = JSON.stringify(err);
  // Devnet's answer for a fee payer that never held SOL (seen 2026-11-29), and the rent variants.
  if (/InvalidAccountForFee|AccountNotFound|InsufficientFunds/.test(text)) {
    return "The demo agent's wallet does not have enough devnet SOL for the fee and receipt rent.";
  }
  return describeError(new Error(text));
}

/** A named reason for an on-chain rejection. `logs` come from the simulation of the same transaction. */
export function rejectionReason(err: TransactionError, logs: string[]): { errorName: string; message: string } {
  const detail = isInstructionError(err) ? err.InstructionError[1] : err;
  const code = typeof detail === "object" && detail !== null ? (detail as { Custom?: number }).Custom : undefined;
  if (code === undefined) {
    return { errorName: typeof detail === "string" ? detail : "TransactionError", message: "The transaction failed on-chain." };
  }
  // The vault program's own errors start at 6000, above every system, token and Anchor framework code.
  const own = idl.errors.find((e) => e.code === code);
  if (own) return { errorName: own.name, message: own.msg };
  // Real devnet log of paying the same memo twice: "Allocate: account Address { … } already in use".
  if (code === 0 && logs.some((line) => line.startsWith("Allocate: account") && line.endsWith("already in use"))) {
    return { errorName: "AlreadyPaid", message: "This was already paid: its receipt exists on-chain." };
  }
  const anchorName = /Error Code: (\w+)\. Error Number: (\d+)/.exec(logs.join("\n"));
  const failure = Object.assign(new Error(JSON.stringify(err)), { logs });
  // Token program error 1: the vault's token account holds less than the amount.
  const emptyVault = code === 1 && logs.includes(`Program ${TOKEN_PROGRAM_ID.toBase58()} failed: custom program error: 0x1`);
  const fallbackName = emptyVault ? "InsufficientFunds" : `CustomError${code}`;
  return {
    errorName: anchorName && Number(anchorName[2]) === code ? anchorName[1] : fallbackName,
    message: describeError(failure),
  };
}

export async function sendAgentPayment(
  { connection, program, agent, confirmDeadlineMs = AGENT_CONFIRM_DEADLINE_MS, onSent }: PayDeps,
  request: AgentPaymentRequest,
): Promise<PaymentOutcome> {
  let transaction: VersionedTransaction;
  let blockhash: string;
  let lastValidBlockHeight: number;
  let logs: string[];
  try {
    const instructions = await agentPayInstructions(program, { ...request, agent: agent.publicKey });
    ({ blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed"));
    const message = new TransactionMessage({
      payerKey: agent.publicKey,
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message();
    transaction = new VersionedTransaction(message);
    const sim = await connection.simulateTransaction(transaction, { sigVerify: false, commitment: "confirmed" });
    logs = sim.value.logs ?? [];
    // A transaction-level error (no SOL for the fee, expired blockhash, rent) would never be recorded
    // on-chain. An instruction error would: send it, so the program's rejection is public.
    if (sim.value.err && !isInstructionError(sim.value.err)) {
      return { status: "not_sent", message: `The agent's payment could not be sent. ${notSentReason(sim.value.err)}` };
    }
    transaction.sign([agent]);
  } catch (err) {
    console.error("agent payment, before sending:", sanitize(err));
    return { status: "not_sent", message: "The payment was not sent: the Solana devnet RPC did not answer." };
  }

  const signature = utils.bytes.bs58.encode(Buffer.from(transaction.signatures[0]));
  try {
    // Report the signature first: if this run is cut off while sending, it is already known.
    onSent?.(signature);
    try {
      await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: true, maxRetries: 3 });
    } catch (sendError) {
      // The node may still have received it; confirmSent below looks the signature up.
      console.error("agent payment, send:", sanitize(sendError));
    }
    const err = await confirmSent(connection, { signature, blockhash, lastValidBlockHeight }, confirmDeadlineMs);
    if (err) return { status: "rejected", signature, ...rejectionReason(err, logs) };
  } catch (confirmError) {
    console.error("agent payment, confirm:", sanitize(confirmError));
    return {
      status: "unknown",
      signature,
      message: "The payment was sent but its result could not be read. Check it on Solana Explorer; do not pay again.",
    };
  }
  const receipt = receiptAddress(vaultAddress(request.owner, program.programId), request.memoHash, program.programId);
  return { status: "paid", signature, receipt: receipt.toBase58() };
}
