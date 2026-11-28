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
