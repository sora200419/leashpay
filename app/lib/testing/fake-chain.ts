// Test helper: a fake devnet that holds real compiled agent_pay transactions and real encoded receipts,
// so verification runs the same decoding it runs against the chain.
import { BN, utils } from "@anchor-lang/core";
import {
  type Connection,
  Keypair,
  type PublicKey,
  type TransactionInstruction,
  TransactionMessage,
  type VersionedTransactionResponse,
} from "@solana/web3.js";

import { type AgentPayment, agentPayInstructions, getProgram } from "../leashpay/client";
import { receiptAddress, vaultAddress } from "../leashpay/pda";

export const fakeSignature = (n: number) => utils.bytes.bs58.encode(Buffer.alloc(64, n));

export interface FakeReceipt {
  vault: PublicKey;
  payee: PublicKey;
  amount: bigint;
  memoHash: Uint8Array;
}

export function fakeChain() {
  const transactions = new Map<string, VersionedTransactionResponse>();
  const accounts = new Map<string, { data: Buffer; owner: PublicKey }>();
  const calls = { getTransaction: 0 };
  /** Reads that answer "not found" before the real answer, as a lagging RPC node would. */
  const stale = { transaction: 0, account: 0 };

  const connection = {
    getTransaction: async (signature: string) => {
      calls.getTransaction++;
      if (stale.transaction > 0) {
        stale.transaction--;
        return null;
      }
      return transactions.get(signature) ?? null;
    },
    getAccountInfoAndContext: async (address: PublicKey) => {
      let found = accounts.get(address.toBase58());
      if (stale.account > 0) {
        stale.account--;
        found = undefined;
      }
      return {
        context: { slot: 1 },
        value: found ? { ...found, lamports: 1, executable: false, rentEpoch: 0 } : null,
      };
    },
  } as unknown as Connection;
  const program = getProgram(connection);

  async function addReceipt({ vault, payee, amount, memoHash }: FakeReceipt) {
    const data = await program.coder.accounts.encode("receipt", {
      vault,
      payee,
      amount: new BN(amount.toString()),
      memoHash: Array.from(memoHash),
      paidAt: new BN(1_800_000_000),
      bump: 255,
    });
    accounts.set(receiptAddress(vault, memoHash).toBase58(), { data, owner: program.programId });
  }

  function addTransaction(signature: string, payer: PublicKey, instructions: TransactionInstruction[], err: unknown = null) {
    const message = new TransactionMessage({
      payerKey: payer,
      recentBlockhash: Keypair.generate().publicKey.toBase58(),
      instructions,
    }).compileToV0Message();
    transactions.set(signature, {
      slot: 1,
      blockTime: 1_800_000_000,
      version: 0,
      transaction: { message, signatures: [signature] },
      meta: { err, loadedAddresses: { writable: [], readonly: [] } },
    } as unknown as VersionedTransactionResponse);
  }

  /** Records a transaction carrying exactly the instructions the agent sends, and its receipt. */
  async function addPayment(signature: string, payment: AgentPayment, options: { err?: unknown; noReceipt?: boolean } = {}) {
    addTransaction(signature, payment.agent, await agentPayInstructions(program, payment), options.err ?? null);
    if (!options.err && !options.noReceipt) {
      await addReceipt({ ...payment, vault: vaultAddress(payment.owner) });
    }
  }

  return { connection, program, addPayment, addTransaction, addReceipt, calls, stale };
}
