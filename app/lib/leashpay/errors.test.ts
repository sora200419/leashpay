import { describe, expect, it } from "vitest";

import { customErrorCode, describeError, sanitize } from "./errors";

const withLogs = (message: string, logs: string[]) => Object.assign(new Error(message), { logs });

describe("describeError", () => {
  it("maps every program error code from the IDL", () => {
    expect(describeError(new Error("custom program error: 0x1770"))).toBe("Vault is paused by its owner");
    expect(describeError(new Error("Error Number: 6002. Error Message: x"))).toBe(
      "Payee is not on the vault's allowlist",
    );
    expect(describeError(new Error('{"InstructionError":[0,{"Custom":6004}]}'))).toBe(
      "Amount exceeds what is left of the daily limit",
    );
  });

  it("maps Anchor constraint errors the owner UI can hit", () => {
    expect(describeError(new Error("custom program error: 0x7d6"))).toBe("This wallet does not own this vault.");
  });

  it("reads token program errors from logs, not as LeashPay errors", () => {
    const err = withLogs("Transaction simulation failed: custom program error: 0x1", [
      "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA failed: custom program error: 0x1",
    ]);
    expect(describeError(err)).toBe("Not enough USDC in the source account.");
  });

  it("explains wallet rejection, expiry and RPC failures", () => {
    const rejected = Object.assign(new Error("User rejected the request."), { name: "WalletSignTransactionError" });
    expect(describeError(rejected)).toBe("You rejected the request in your wallet.");
    expect(describeError(new Error("Blockhash not found"))).toMatch(/expired/);
    expect(describeError(new TypeError("fetch failed"))).toMatch(/RPC did not answer/);
  });

  it("reads error codes by the program that failed: System program code 1 is SOL for rent, not USDC", () => {
    // Withdraw's create-ATA step from a wallet that can pay the fee but not the rent (CPI into the
    // System program; the token program also appears in the logs via GetAccountDataSize).
    const ataRent = withLogs('Simulation failed: {"InstructionError":[0,{"Custom":1}]}', [
      "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL invoke [1]",
      "Program log: Create",
      "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [2]",
      "Program log: Instruction: GetAccountDataSize",
      "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
      "Program 11111111111111111111111111111111 invoke [2]",
      "Transfer: insufficient lamports 1000, need 2039280",
      "Program 11111111111111111111111111111111 failed: custom program error: 0x1",
      "Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL failed: custom program error: 0x1",
    ]);
    expect(describeError(ataRent)).toMatch(/not have enough devnet SOL/);

    // Creating a vault that already exists (Anchor `init` → System program create_account).
    const exists = withLogs('Simulation failed: {"InstructionError":[0,{"Custom":0}]}', [
      "Program HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg invoke [1]",
      "Program log: Instruction: InitializeVault",
      "Program 11111111111111111111111111111111 invoke [2]",
      "Allocate: account Address { address: x, base: None } already in use",
      "Program 11111111111111111111111111111111 failed: custom program error: 0x0",
      "Program HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg failed: custom program error: 0x0",
    ]);
    expect(describeError(exists)).toMatch(/already exists/);

    // A LeashPay error raised by the program itself still maps through the IDL.
    const paused = withLogs('{"InstructionError":[0,{"Custom":6000}]}', [
      "Program HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg invoke [1]",
      "Program HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg failed: custom program error: 0x1770",
    ]);
    expect(describeError(paused)).toBe("Vault is paused by its owner");
  });

  it("explains a payer left below rent by a new account", () => {
    expect(
      describeError(new Error('Simulation failed: {"InsufficientFundsForRent":{"account_index":0}}')),
    ).toMatch(/not have enough devnet SOL for this transaction \(fee and account rent\)/);
  });

  it("treats a simulation BlockhashNotFound as expired (nothing was sent)", () => {
    expect(describeError(new Error('Simulation failed: "BlockhashNotFound"'))).toMatch(/expired/);
  });

  it("explains a fee payer without devnet SOL", () => {
    // The exact message devnet produced for an unfunded wallet, through sendInstructions.
    expect(
      describeError(Object.assign(new Error('Simulation failed: "InvalidAccountForFee"'), { name: "TransactionFailedError" })),
    ).toMatch(/no devnet SOL/);
    expect(describeError(new Error('Simulation failed: "AccountNotFound"'))).toMatch(/no devnet SOL/);
    expect(describeError(new Error('Simulation failed: "InsufficientFundsForFee"'))).toMatch(/no devnet SOL/);
  });

  it("falls back to an unknown code or a sanitised message", () => {
    expect(describeError(new Error("custom program error: 0x270f"))).toBe("Transaction failed with error code 9999.");
    expect(describeError(new Error("something odd\nAuthorization: Bearer secret"))).toBe("Error: something odd");
  });
});

describe("sanitize", () => {
  it("keeps only the name and first line, never extra fields", () => {
    const err = Object.assign(new Error("boom\nheaders: {api-key: sk-test-not-real}"), {
      config: { headers: { "x-api-key": "sk-test-not-real" } },
    });
    expect(sanitize(err)).toBe("Error: boom");
    expect(sanitize({ apiKey: "sk-test-not-real" })).toBe("Unexpected error.");
  });

  it("extracts codes from each format", () => {
    expect(customErrorCode(new Error("custom program error: 0x1771"))).toBe(6001);
    expect(customErrorCode(new Error("Error Number: 2006."))).toBe(2006);
    expect(customErrorCode(new Error("nothing"))).toBeUndefined();
  });
});
