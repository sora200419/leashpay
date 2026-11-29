import { AccountLayout, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  type Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  type Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import {
  CONFIRM_DEADLINE_MS,
  errorSignature,
  keepKnownVault,
  loadDashboard,
  sendInstructions,
  tokenBalances,
  TransactionFailedError,
  TransactionOutcomeUnknownError,
} from "./chain";
import type { LeashProgram } from "./client";
import { describeError } from "./errors";
import { vaultAddress, vaultTokenAddress } from "./pda";

const owner = Keypair.generate().publicKey;
const blockhash = Keypair.generate().publicKey.toBase58();
const ix: TransactionInstruction = SystemProgram.transfer({
  fromPubkey: owner,
  toPubkey: Keypair.generate().publicKey,
  lamports: 1,
});

function fakeConnection(over: Partial<Record<keyof Connection, unknown>> = {}) {
  return {
    getLatestBlockhash: vi.fn().mockResolvedValue({ blockhash, lastValidBlockHeight: 100 }),
    simulateTransaction: vi.fn().mockResolvedValue({ value: { err: null, logs: [] } }),
    confirmTransaction: vi.fn().mockResolvedValue({ value: { err: null } }),
    ...over,
  } as unknown as Connection & Record<string, ReturnType<typeof vi.fn>>;
}

function fakeWallet(signature = "sig111") {
  return { publicKey: owner, sendTransaction: vi.fn().mockResolvedValue(signature) };
}

describe("sendInstructions", () => {
  it("simulates, sends one transaction through the wallet, confirms and returns the signature", async () => {
    const connection = fakeConnection();
    const wallet = fakeWallet();
    await expect(sendInstructions(connection, wallet, [ix])).resolves.toBe("sig111");

    expect(connection.simulateTransaction).toHaveBeenCalledTimes(1);
    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1);
    const tx = wallet.sendTransaction.mock.calls[0][0] as Transaction;
    expect(tx.feePayer?.equals(owner)).toBe(true);
    expect(tx.recentBlockhash).toBe(blockhash);
    expect(tx.instructions).toHaveLength(1);
    expect(connection.confirmTransaction).toHaveBeenCalledWith(
      { signature: "sig111", blockhash, lastValidBlockHeight: 100 },
      "confirmed",
    );
  });

  it("stops before the wallet prompt when simulation fails, keeping the program error", async () => {
    const connection = fakeConnection({
      simulateTransaction: vi.fn().mockResolvedValue({
        value: {
          err: { InstructionError: [0, { Custom: 6005 }] },
          logs: ["Program log: AnchorError occurred. Error Code: InvalidLimits. Error Number: 6005."],
        },
      }),
    });
    const wallet = fakeWallet();
    const err = await sendInstructions(connection, wallet, [ix]).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(TransactionFailedError);
    expect(wallet.sendTransaction).not.toHaveBeenCalled();
    expect(describeError(err)).toBe("Limits must satisfy 0 < per_tx_limit <= daily_limit");
  });

  it("reports a transaction that failed after sending, with its signature for the explorer link", async () => {
    const connection = fakeConnection({
      confirmTransaction: vi.fn().mockResolvedValue({ value: { err: { InstructionError: [0, { Custom: 6000 }] } } }),
    });
    const err = await sendInstructions(connection, fakeWallet("sig222"), [ix]).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(TransactionFailedError);
    expect((err as TransactionFailedError).signature).toBe("sig222");
    expect(describeError(err)).toBe("Vault is paused by its owner");
  });

  describe("when confirmation cannot be read after sending", () => {
    // web3.js 1.99 throws TransactionExpiredBlockheightExceededError on expiry (also when it just missed
    // the websocket notification), and rejects with the raw TransactionError object on a failed status.
    const expiry = Object.assign(new Error("Signature sig333 has expired: block height exceeded."), {
      name: "TransactionExpiredBlockheightExceededError",
    });

    it("returns the signature when a status lookup shows it confirmed", async () => {
      const connection = fakeConnection({
        confirmTransaction: vi.fn().mockRejectedValue(expiry),
        getSignatureStatus: vi.fn().mockResolvedValue({ value: { err: null, confirmationStatus: "confirmed" } }),
      });
      await expect(sendInstructions(connection, fakeWallet("sig333"), [ix])).resolves.toBe("sig333");
      expect(connection.getSignatureStatus).toHaveBeenCalledWith("sig333", { searchTransactionHistory: true });
    });

    it("reports an unknown outcome with the signature, never 'expired, try again', when it is not found", async () => {
      const connection = fakeConnection({
        confirmTransaction: vi.fn().mockRejectedValue(expiry),
        getSignatureStatus: vi.fn().mockResolvedValue({ value: null }),
      });
      const err = await sendInstructions(connection, fakeWallet("sig333"), [ix]).catch((e: unknown) => e);

      expect(err).toBeInstanceOf(TransactionOutcomeUnknownError);
      expect(errorSignature(err)).toBe("sig333");
      // Exactly the user-facing sentence: no "TransactionOutcomeUnknownError:" prefix, no "try again".
      expect(describeError(err)).toBe(
        "The transaction was sent, but its confirmation could not be read. Check it on Solana Explorer and refresh before trying again.",
      );
    });

    it("stops waiting at the deadline when confirmation never settles (RPC down after sending)", async () => {
      const connection = fakeConnection({
        confirmTransaction: vi.fn().mockReturnValue(new Promise(() => {})), // web3.js polling forever
        getSignatureStatus: vi.fn().mockResolvedValue({ value: null }),
      });
      const err = await sendInstructions(connection, fakeWallet("sig555"), [ix], { confirmDeadlineMs: 20 }).catch(
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(TransactionOutcomeUnknownError);
      expect(errorSignature(err)).toBe("sig555");
      expect(connection.getSignatureStatus).toHaveBeenCalledTimes(1);
      expect(CONFIRM_DEADLINE_MS).toBe(90_000);
    });

    it("reports an unknown outcome when the status lookup itself fails", async () => {
      const connection = fakeConnection({
        confirmTransaction: vi.fn().mockRejectedValue(expiry),
        getSignatureStatus: vi.fn().mockRejectedValue(new TypeError("fetch failed")),
      });
      const err = await sendInstructions(connection, fakeWallet("sig333"), [ix]).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(TransactionOutcomeUnknownError);
      expect(errorSignature(err)).toBe("sig333");
    });

    it("keeps the signature and the program error when confirm rejects with a plain TransactionError", async () => {
      const txError = { InstructionError: [0, { Custom: 6000 }] };
      const connection = fakeConnection({
        confirmTransaction: vi.fn().mockRejectedValue(txError),
        getSignatureStatus: vi.fn().mockResolvedValue({ value: { err: txError, confirmationStatus: "confirmed" } }),
      });
      const err = await sendInstructions(connection, fakeWallet("sig444"), [ix]).catch((e: unknown) => e);

      expect(err).toBeInstanceOf(TransactionFailedError);
      expect(errorSignature(err)).toBe("sig444");
      expect(describeError(err)).toBe("Vault is paused by its owner");
    });
  });

  it("passes a wallet rejection through unchanged", async () => {
    const wallet = fakeWallet();
    wallet.sendTransaction.mockRejectedValue(
      Object.assign(new Error("User rejected the request."), { name: "WalletSendTransactionError" }),
    );
    const err = await sendInstructions(fakeConnection(), wallet, [ix]).catch((e: unknown) => e);
    expect(describeError(err)).toBe("You rejected the request in your wallet.");
  });
});

function tokenAccountData(mint: PublicKey, tokenOwner: PublicKey, amount: bigint): Buffer {
  const data = Buffer.alloc(AccountLayout.span);
  AccountLayout.encode(
    {
      mint,
      owner: tokenOwner,
      amount,
      delegateOption: 0,
      delegate: PublicKey.default,
      state: 1,
      isNativeOption: 0,
      isNative: BigInt(0),
      delegatedAmount: BigInt(0),
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data,
  );
  return data;
}

const mint = Keypair.generate().publicKey;
const tokenInfo = (amount: bigint) => ({
  owner: TOKEN_PROGRAM_ID,
  data: tokenAccountData(mint, owner, amount),
  lamports: 1,
  executable: false,
});

describe("keepKnownVault", () => {
  const empty = { vault: null, vaultBalance: BigInt(0), ownerBalance: null, receipts: [] };
  const known = { ...empty, vault: { paused: false } as never, vaultBalance: BigInt(5) };

  it("keeps a vault that was seen when a later read says there is none", () => {
    expect(keepKnownVault(known, empty)).toBe(known);
  });

  it("otherwise takes the new read", () => {
    const next = { ...known, vaultBalance: BigInt(7) };
    expect(keepKnownVault(known, next)).toBe(next);
    expect(keepKnownVault(undefined, empty)).toBe(empty);
    expect(keepKnownVault(empty, known)).toBe(known);
  });
});

describe("tokenBalances", () => {
  it("decodes u64 amounts exactly and returns null for missing accounts", async () => {
    const big = BigInt("18446744073709551615");
    const connection = fakeConnection({
      getMultipleAccountsInfo: vi.fn().mockResolvedValue([tokenInfo(big), null]),
    });
    await expect(tokenBalances(connection, [owner, mint])).resolves.toEqual([big, null]);
  });

  it("refuses an account that is not owned by the token program", async () => {
    const connection = fakeConnection({
      getMultipleAccountsInfo: vi.fn().mockResolvedValue([{ ...tokenInfo(BigInt(1)), owner: SystemProgram.programId }]),
    });
    await expect(tokenBalances(connection, [owner])).rejects.toThrow(/not an SPL token account/);
  });
});

describe("loadDashboard", () => {
  const programId = new PublicKey("HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg");
  const vault = vaultAddress(owner, programId);
  const BN = (n: number) => ({ toString: () => String(n), toNumber: () => n });
  const vaultAccount = {
    owner,
    agent: Keypair.generate().publicKey,
    mint,
    perTxLimit: BN(5_000_000),
    dailyLimit: BN(20_000_000),
    spentToday: BN(0),
    dayStart: BN(1_700_000_000),
    paused: false,
    allowedPayees: [],
  };

  function fakeProgram(answers: (typeof vaultAccount | null)[]) {
    const fetchNullable = vi.fn();
    for (const a of answers) fetchNullable.mockResolvedValueOnce(a);
    return {
      program: {
        programId,
        account: { vault: { fetchNullable }, receipt: { all: vi.fn().mockResolvedValue([]) } },
      } as unknown as LeashProgram,
      fetchNullable,
    };
  }

  it("after creating the vault, retries a stale 'not found' answer before believing it", async () => {
    const { program, fetchNullable } = fakeProgram([null, null, vaultAccount]);
    const getMultipleAccountsInfo = vi.fn().mockResolvedValue([tokenInfo(BigInt(0)), tokenInfo(BigInt(7))]);
    const data = await loadDashboard(program, fakeConnection({ getMultipleAccountsInfo }), owner, mint, {
      expectVault: true,
      retryDelayMs: 0,
    });

    expect(fetchNullable).toHaveBeenCalledTimes(3);
    expect(data.vault?.address.equals(vault)).toBe(true);
    expect(data.ownerBalance).toBe(BigInt(7));
    const [accounts] = getMultipleAccountsInfo.mock.calls[0] as [PublicKey[]];
    expect(accounts[0].equals(vaultTokenAddress(vault, mint))).toBe(true);
    expect(accounts[1].equals(getAssociatedTokenAddressSync(mint, owner))).toBe(true);
  });

  it("without a fresh create, one 'not found' means no vault (create form), and the owner balance is read", async () => {
    const { program, fetchNullable } = fakeProgram([null]);
    const connection = fakeConnection({ getMultipleAccountsInfo: vi.fn().mockResolvedValue([null]) });
    const data = await loadDashboard(program, connection, owner, mint);

    expect(fetchNullable).toHaveBeenCalledTimes(1);
    expect(data).toEqual({ vault: null, vaultBalance: BigInt(0), ownerBalance: null, receipts: [] });
  });

  it("gives up after three retries and reports no vault", async () => {
    const { program, fetchNullable } = fakeProgram([null, null, null, null]);
    const connection = fakeConnection({ getMultipleAccountsInfo: vi.fn().mockResolvedValue([null]) });
    const data = await loadDashboard(program, connection, owner, mint, { expectVault: true, retryDelayMs: 0 });
    expect(fetchNullable).toHaveBeenCalledTimes(4);
    expect(data.vault).toBeNull();
  });
});
