// Sending owner transactions through the connected wallet, and reading everything the dashboard shows.
import { AccountLayout, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  type Connection,
  type PublicKey,
  Transaction,
  type TransactionError,
  type TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import { fetchReceipts, fetchVault, type LeashProgram, type ReceiptView, type VaultView } from "./client";
import { vaultTokenAddress } from "./pda";

/** The part of the wallet adapter's `useWallet()` that sending needs. */
export interface SendingWallet {
  publicKey: PublicKey;
  sendTransaction(transaction: Transaction, connection: Connection): Promise<string>;
}

/** A transaction the chain rejected; `logs` feed `describeError`, `signature` is set when it was sent. */
export class TransactionFailedError extends Error {
  constructor(
    message: string,
    readonly logs?: string[],
    readonly signature?: string,
  ) {
    super(message);
    this.name = "TransactionFailedError";
  }
}

/** A blockhash is valid for ~60-90 s, so after this the transaction has landed or will never land. */
export const CONFIRM_DEADLINE_MS = 90_000;

/**
 * Simulates, then asks the wallet to sign and send, then waits for confirmation (at most
 * `confirmDeadlineMs`, after which the outcome is looked up once and otherwise reported as unknown).
 * Simulating first shows a program rejection (for example InvalidLimits) before the wallet prompt.
 */
export async function sendInstructions(
  connection: Connection,
  wallet: SendingWallet,
  instructions: TransactionInstruction[],
  { confirmDeadlineMs = CONFIRM_DEADLINE_MS }: { confirmDeadlineMs?: number } = {},
): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");

  const message = new TransactionMessage({
    payerKey: wallet.publicKey,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message();
  const sim = await connection.simulateTransaction(new VersionedTransaction(message), {
    sigVerify: false,
    commitment: "confirmed",
  });
  if (sim.value.err) {
    throw new TransactionFailedError(
      `Simulation failed: ${JSON.stringify(sim.value.err)}`,
      sim.value.logs ?? undefined,
    );
  }

  const tx = new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
  const signature = await wallet.sendTransaction(tx, connection);

  const err = await confirmSent(connection, { signature, blockhash, lastValidBlockHeight }, confirmDeadlineMs);
  if (err) {
    throw new TransactionFailedError(`Transaction failed: ${JSON.stringify(err)}`, undefined, signature);
  }
  return signature;
}

/**
 * Waits for a sent transaction. Returns `null` when it succeeded and the on-chain error when it failed;
 * throws `TransactionOutcomeUnknownError` when neither can be established. From the moment it was sent
 * the transaction may have landed: a failure to confirm is "unknown", never "failed, try again".
 */
export async function confirmSent(
  connection: Connection,
  { signature, blockhash, lastValidBlockHeight }: { signature: string; blockhash: string; lastValidBlockHeight: number },
  confirmDeadlineMs: number = CONFIRM_DEADLINE_MS,
): Promise<TransactionError | null> {
  let confirmed: Awaited<ReturnType<Connection["confirmTransaction"]>>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // web3.js keeps polling block height forever while the HTTP RPC is down, so cap the wait.
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`No confirmation within ${Math.round(confirmDeadlineMs / 1000)} s`)),
        confirmDeadlineMs,
      );
    });
    confirmed = await Promise.race([
      connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed"),
      deadline,
    ]);
  } catch (confirmError) {
    // web3.js throws on expiry (a missed websocket notification looks the same) and rejects with the
    // raw TransactionError object when its status check sees a failure. Look the signature up once.
    return settleUnconfirmed(connection, signature, confirmError);
  } finally {
    clearTimeout(timer);
  }
  return confirmed.value.err;
}

async function settleUnconfirmed(
  connection: Connection,
  signature: string,
  cause: unknown,
): Promise<TransactionError | null> {
  let status;
  try {
    status = (await connection.getSignatureStatus(signature, { searchTransactionHistory: true })).value;
  } catch (statusError) {
    throw new TransactionOutcomeUnknownError(signature, { cause: [cause, statusError] });
  }
  if (status?.err) return status.err;
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return null;
  // Not found (yet) or only processed: one read from a load-balanced RPC is not proof it was dropped.
  throw new TransactionOutcomeUnknownError(signature, { cause });
}

/** The wallet sent the transaction but its result could not be read; check the explorer before retrying. */
export class TransactionOutcomeUnknownError extends Error {
  constructor(
    readonly signature: string,
    options?: { cause?: unknown },
  ) {
    super(
      "The transaction was sent, but its confirmation could not be read. Check it on Solana Explorer and refresh before trying again.",
      options,
    );
    this.name = "TransactionOutcomeUnknownError";
  }
}

/** The signature of a sent transaction that failed or has an unknown outcome, for the explorer link. */
export function errorSignature(err: unknown): string | undefined {
  return err instanceof TransactionFailedError || err instanceof TransactionOutcomeUnknownError
    ? err.signature
    : undefined;
}

/** Token balances (minor units) of the given accounts; `null` where the account does not exist. */
export async function tokenBalances(connection: Connection, accounts: PublicKey[]): Promise<(bigint | null)[]> {
  const infos = await connection.getMultipleAccountsInfo(accounts, "confirmed");
  return infos.map((info, i) => {
    if (!info) return null;
    if (!info.owner.equals(TOKEN_PROGRAM_ID) || info.data.length < AccountLayout.span) {
      throw new Error(`Account ${accounts[i].toBase58()} is not an SPL token account.`);
    }
    return AccountLayout.decode(info.data).amount;
  });
}

export interface DashboardData {
  vault: VaultView | null;
  /** USDC in the vault's token account. */
  vaultBalance: bigint;
  /** USDC in the owner's associated token account; `null` when the wallet has no USDC account yet. */
  ownerBalance: bigint | null;
  receipts: ReceiptView[];
}

/**
 * The program has no instruction that closes a vault, so "no vault" after one was seen is a stale
 * answer from a lagging RPC node: keep what is on screen instead of showing the create form again.
 */
export function keepKnownVault(previous: DashboardData | undefined, next: DashboardData): DashboardData {
  return previous?.vault && !next.vault ? previous : next;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Reads the owner's vault, both USDC balances and the vault's receipts.
 * `expectVault`: right after creating the vault, a load-balanced RPC can still answer "not found",
 * so retry a few times before believing it.
 */
export async function loadDashboard(
  program: LeashProgram,
  connection: Connection,
  owner: PublicKey,
  mint: PublicKey,
  { expectVault = false, retryDelayMs = 1500 }: { expectVault?: boolean; retryDelayMs?: number } = {},
): Promise<DashboardData> {
  let vault = await fetchVault(program, owner);
  for (let attempt = 0; expectVault && !vault && attempt < 3; attempt++) {
    await sleep(retryDelayMs);
    vault = await fetchVault(program, owner);
  }

  if (!vault) {
    const [ownerBalance] = await tokenBalances(connection, [getAssociatedTokenAddressSync(mint, owner)]);
    return { vault: null, vaultBalance: BigInt(0), ownerBalance, receipts: [] };
  }

  // An existing vault's own mint wins over the configured one.
  const ownerToken = getAssociatedTokenAddressSync(vault.mint, owner);
  const [[vaultBalance, ownerBalance], receipts] = await Promise.all([
    tokenBalances(connection, [vaultTokenAddress(vault.address, vault.mint), ownerToken]),
    fetchReceipts(program, vault.address),
  ]);
  return { vault, vaultBalance: vaultBalance ?? BigInt(0), ownerBalance, receipts };
}
