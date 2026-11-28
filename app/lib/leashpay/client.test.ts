import { BorshInstructionCoder, type Idl } from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import {
  dailyWindow,
  depositIx,
  getProgram,
  initializeVaultIx,
  SECONDS_PER_DAY,
  setPausedIx,
  setPolicyIx,
  withdrawInstructions,
  withdrawIx,
} from "./client";
import idl from "./leash_vault.json";
import { PROGRAM_ID, vaultAddress, vaultTokenAddress } from "./pda";

// Instruction building never touches the network; this URL is never contacted.
const program = getProgram(new Connection("http://127.0.0.1:1"));
const OWNER = new PublicKey("9jZkfsiMPirmVgWyRhijWHYJBGGq6WLLzT4XKQ5Kw6o8");
const MINT = new PublicKey("55Lt4YCgPQDWDuP2SC2t1RaEMiX7dEZGf9m5mgcUFp4W");
const AGENT = PublicKey.unique();
const PAYEE = PublicKey.unique();
const VAULT = vaultAddress(OWNER);

const idlIx = (name: string) => {
  const ix = idl.instructions.find((i) => i.name === name);
  if (!ix) throw new Error(`IDL has no instruction ${name}`);
  return ix;
};

/** Checks program id, discriminator, and that accounts follow the IDL order with the right flags. */
function expectMatchesIdl(ix: TransactionInstruction, name: string, expected: Record<string, PublicKey>) {
  const def = idlIx(name);
  expect(ix.programId.equals(PROGRAM_ID)).toBe(true);
  expect(Array.from(ix.data.subarray(0, 8))).toEqual(def.discriminator);
  expect(ix.keys).toHaveLength(def.accounts.length);
  def.accounts.forEach((acc, i) => {
    const key = ix.keys[i];
    expect(key.pubkey.toBase58(), `account ${acc.name}`).toBe(expected[acc.name].toBase58());
    expect(key.isSigner, `${acc.name} signer`).toBe(Boolean((acc as { signer?: boolean }).signer));
    expect(key.isWritable, `${acc.name} writable`).toBe(Boolean((acc as { writable?: boolean }).writable));
  });
}

const coder = new BorshInstructionCoder(idl as Idl);
const decode = (ix: TransactionInstruction) => coder.decode(Buffer.from(ix.data));

describe("owner instruction builders", () => {
  it("initialize_vault uses the vault PDA, its ATA and encodes the policy", async () => {
    const ix = await initializeVaultIx(program, OWNER, MINT, {
      agent: AGENT,
      perTxLimit: BigInt(5_000_000),
      dailyLimit: BigInt(20_000_000),
      allowedPayees: [PAYEE],
    });
    expectMatchesIdl(ix, "initialize_vault", {
      owner: OWNER,
      vault: VAULT,
      mint: MINT,
      vault_token: vaultTokenAddress(VAULT, MINT),
      token_program: TOKEN_PROGRAM_ID,
      associated_token_program: ASSOCIATED_TOKEN_PROGRAM_ID,
      system_program: SystemProgram.programId,
    });
    // The raw-IDL coder returns the IDL's snake_case argument names.
    const d = decode(ix)!.data as Record<string, { toString(): string } | PublicKey[]>;
    expect(d.agent.toString()).toBe(AGENT.toBase58());
    expect(d.per_tx_limit.toString()).toBe("5000000");
    expect(d.daily_limit.toString()).toBe("20000000");
    expect((d.allowed_payees as PublicKey[]).map((p) => p.toBase58())).toEqual([PAYEE.toBase58()]);
  });

  it("deposit and withdraw move between the owner's ATA and the vault ATA", async () => {
    const accounts = {
      owner: OWNER,
      vault: VAULT,
      mint: MINT,
      owner_token: getAssociatedTokenAddressSync(MINT, OWNER),
      vault_token: vaultTokenAddress(VAULT, MINT),
      token_program: TOKEN_PROGRAM_ID,
    };
    const dep = await depositIx(program, OWNER, MINT, BigInt(100_000_000));
    expectMatchesIdl(dep, "deposit", accounts);
    expect(String((decode(dep)!.data as { amount: unknown }).amount)).toBe("100000000");

    const wd = await withdrawIx(program, OWNER, MINT, BigInt(1));
    expectMatchesIdl(wd, "withdraw", accounts);
    expect(String((decode(wd)!.data as { amount: unknown }).amount)).toBe("1");
  });

  it("withdrawInstructions creates the owner's USDC account first (idempotent, owner pays), then withdraws", async () => {
    const ixs = await withdrawInstructions(program, OWNER, MINT, BigInt(4_000_000));
    expect(ixs).toHaveLength(2);

    const [create, wd] = ixs;
    expect(create.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).toBe(true);
    expect(Array.from(create.data)).toEqual([1]); // 1 = CreateIdempotent
    const ownerAta = getAssociatedTokenAddressSync(MINT, OWNER);
    expect(create.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable])).toEqual([
      [OWNER.toBase58(), true, true], // payer
      [ownerAta.toBase58(), false, true], // the account to create
      [OWNER.toBase58(), false, false], // its owner
      [MINT.toBase58(), false, false],
      [SystemProgram.programId.toBase58(), false, false],
      [TOKEN_PROGRAM_ID.toBase58(), false, false],
    ]);

    expectMatchesIdl(wd, "withdraw", {
      owner: OWNER,
      vault: VAULT,
      mint: MINT,
      owner_token: ownerAta,
      vault_token: vaultTokenAddress(VAULT, MINT),
      token_program: TOKEN_PROGRAM_ID,
    });
    expect(String((decode(wd)!.data as { amount: unknown }).amount)).toBe("4000000");
  });

  it("u64 amounts above 2^53 survive encoding exactly", async () => {
    const big = BigInt("18446744073709551615");
    const ix = await depositIx(program, OWNER, MINT, big);
    expect(String((decode(ix)!.data as { amount: unknown }).amount)).toBe(big.toString());
  });

  it("set_policy and set_paused only need the owner and the vault", async () => {
    const pol = await setPolicyIx(program, OWNER, {
      agent: AGENT,
      perTxLimit: BigInt(1),
      dailyLimit: BigInt(2),
      allowedPayees: [],
    });
    expectMatchesIdl(pol, "set_policy", { owner: OWNER, vault: VAULT });
    const pause = await setPausedIx(program, OWNER, true);
    expectMatchesIdl(pause, "set_paused", { owner: OWNER, vault: VAULT });
    expect((decode(pause)!.data as { paused: boolean }).paused).toBe(true);
  });
});

describe("dailyWindow (mirrors Vault::roll_day)", () => {
  const T0 = 1_767_225_600; // 2026-01-01T00:00:00Z, fixed
  const vault = { dayStart: T0, spentToday: BigInt(7) };

  it("keeps today's spend until exactly one day has passed", () => {
    expect(dailyWindow(vault, T0 + SECONDS_PER_DAY - 1)).toEqual({ spent: BigInt(7), windowEnd: T0 + SECONDS_PER_DAY });
  });

  it("resets at exactly 24 h and stays aligned to whole days", () => {
    expect(dailyWindow(vault, T0 + SECONDS_PER_DAY)).toEqual({ spent: BigInt(0), windowEnd: T0 + 2 * SECONDS_PER_DAY });
    expect(dailyWindow(vault, T0 + 3 * SECONDS_PER_DAY + 500)).toEqual({
      spent: BigInt(0),
      windowEnd: T0 + 4 * SECONDS_PER_DAY,
    });
  });
});
