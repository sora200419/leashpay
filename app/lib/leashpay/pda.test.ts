import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import idl from "./leash_vault.json";
import { PROGRAM_ID, RECEIPT_SEED, receiptAddress, VAULT_SEED, vaultAddress, vaultTokenAddress } from "./pda";

const idlConstant = (name: string) => {
  const c = idl.constants.find((k) => k.name === name);
  if (!c) throw new Error(`IDL has no constant ${name}`);
  return Uint8Array.from(JSON.parse(c.value) as number[]);
};

const OWNER = new PublicKey("9jZkfsiMPirmVgWyRhijWHYJBGGq6WLLzT4XKQ5Kw6o8");
const MINT = new PublicKey("55Lt4YCgPQDWDuP2SC2t1RaEMiX7dEZGf9m5mgcUFp4W");

describe("PDA helpers", () => {
  it("use the seeds the program publishes in its IDL", () => {
    expect(VAULT_SEED).toEqual(idlConstant("VAULT_SEED"));
    expect(RECEIPT_SEED).toEqual(idlConstant("RECEIPT_SEED"));
    expect(PROGRAM_ID.toBase58()).toBe("HWtNv1iPaxTBk9wJGvquLfjRpDbB8Qn9GZrLuZqxjsLg");
  });

  it("derive an off-curve vault PDA per owner", () => {
    const vault = vaultAddress(OWNER);
    expect(PublicKey.isOnCurve(vault.toBytes())).toBe(false);
    expect(vaultAddress(OWNER).equals(vault)).toBe(true);
    expect(vaultAddress(PublicKey.unique()).equals(vault)).toBe(false);
  });

  it("derive the vault token account as the vault PDA's ATA", () => {
    const vault = vaultAddress(OWNER);
    expect(vaultTokenAddress(vault, MINT).equals(getAssociatedTokenAddressSync(MINT, vault, true))).toBe(
      true,
    );
  });

  it("derive one receipt per memo hash and reject wrong hash lengths", () => {
    const vault = vaultAddress(OWNER);
    const a = receiptAddress(vault, new Uint8Array(32).fill(1));
    const b = receiptAddress(vault, new Uint8Array(32).fill(2));
    expect(a.equals(b)).toBe(false);
    expect(() => receiptAddress(vault, new Uint8Array(31))).toThrow(/32 bytes/);
  });
});
