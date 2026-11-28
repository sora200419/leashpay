// Owner path on real devnet through the same code the dashboard uses (sendInstructions + client builders).
// Skipped unless LEASHPAY_E2E_OWNER_KEYPAIR points at a keypair JSON file (outside the repo) of a fresh,
// funded owner: ~0.1 devnet SOL and exactly 50 mock USDC, no vault yet. Run it with:
//   LEASHPAY_E2E_OWNER_KEYPAIR=/tmp/leashpay-e2e/owner.json npx vitest run lib/leashpay/devnet.e2e.test.ts
// Devnet only. It prints transaction signatures (public), never the key.
import { readFile } from "node:fs/promises";

import { createCloseAccountInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, type PublicKey, type Transaction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { loadDashboard, type SendingWallet, sendInstructions } from "./chain";
import {
  depositIx,
  getProgram,
  initializeVaultIx,
  type PolicyInput,
  setPausedIx,
  setPolicyIx,
  withdrawInstructions,
} from "./client";
import { CONNECTION_CONFIG, explorerTxUrl, RPC_URL, USDC_MINT } from "./config";
import { describeError } from "./errors";

const KEYPAIR_PATH = process.env.LEASHPAY_E2E_OWNER_KEYPAIR;
const usdc = (n: number) => BigInt(Math.round(n * 1_000_000));
const STEP_TIMEOUT = 120_000;

describe.skipIf(!KEYPAIR_PATH)("devnet owner path (LEASHPAY_E2E_OWNER_KEYPAIR)", () => {
  const connection = new Connection(RPC_URL, CONNECTION_CONFIG);
  const program = getProgram(connection);
  let owner: Keypair;
  let wallet: SendingWallet;
  const agent = Keypair.generate().publicKey;
  const payeeA = Keypair.generate().publicKey;
  const payeeB = Keypair.generate().publicKey;
  const signatures: Record<string, string> = {};

  const load = (expectVault = false) => loadDashboard(program, connection, owner.publicKey, USDC_MINT, { expectVault });
  async function send(step: string, ixs: Awaited<ReturnType<typeof withdrawInstructions>>) {
    const sig = await sendInstructions(connection, wallet, ixs);
    signatures[step] = sig;
    console.log(`${step}: ${explorerTxUrl(sig)}`);
    return sig;
  }
  async function rejected(ixs: Awaited<ReturnType<typeof withdrawInstructions>>): Promise<string> {
    const err = await sendInstructions(connection, wallet, ixs).then(
      () => {
        throw new Error("expected the transaction to be rejected");
      },
      (e: unknown) => e,
    );
    return describeError(err);
  }
  const policy = (over: Partial<PolicyInput> = {}): PolicyInput => ({
    agent,
    perTxLimit: usdc(5),
    dailyLimit: usdc(20),
    allowedPayees: [payeeA],
    ...over,
  });
  const keys = (list: PublicKey[]) => list.map((k) => k.toBase58());

  it("loads the fresh owner: no vault, 50 USDC in the wallet", { timeout: STEP_TIMEOUT }, async () => {
    const secret = JSON.parse(await readFile(KEYPAIR_PATH!, "utf8")) as number[];
    owner = Keypair.fromSecretKey(Uint8Array.from(secret));
    wallet = {
      publicKey: owner.publicKey,
      sendTransaction: async (tx: Transaction, conn: Connection) => {
        tx.sign(owner);
        return conn.sendRawTransaction(tx.serialize());
      },
    };
    const data = await load();
    expect(data.vault).toBeNull();
    expect(data.ownerBalance).toBe(usdc(50));
  });

  it("creates the vault with the policy, then refuses to create it twice", { timeout: STEP_TIMEOUT }, async () => {
    await send("create", [await initializeVaultIx(program, owner.publicKey, USDC_MINT, policy())]);
    const data = await load(true);
    expect(data.vault).not.toBeNull();
    expect(data.vault!.agent.equals(agent)).toBe(true);
    expect(data.vault!.perTxLimit).toBe(usdc(5));
    expect(data.vault!.dailyLimit).toBe(usdc(20));
    expect(keys(data.vault!.allowedPayees)).toEqual(keys([payeeA]));
    expect(data.vault!.paused).toBe(false);
    expect(data.vaultBalance).toBe(BigInt(0));

    const again = await rejected([await initializeVaultIx(program, owner.publicKey, USDC_MINT, policy())]);
    expect(again).toMatch(/already exists/);
  });

  it("deposits all 50 USDC", { timeout: STEP_TIMEOUT }, async () => {
    await send("deposit", [await depositIx(program, owner.publicKey, USDC_MINT, usdc(50))]);
    const data = await load();
    expect(data.vaultBalance).toBe(usdc(50));
    expect(data.ownerBalance).toBe(BigInt(0));
  });

  it("withdraws into a wallet whose USDC account was closed (first-time account creation)", { timeout: STEP_TIMEOUT }, async () => {
    const ownerAta = getAssociatedTokenAddressSync(USDC_MINT, owner.publicKey);
    await send("close-owner-ata", [createCloseAccountInstruction(ownerAta, owner.publicKey, owner.publicKey)]);
    expect((await load()).ownerBalance).toBeNull();

    await send("withdraw", await withdrawInstructions(program, owner.publicKey, USDC_MINT, usdc(4)));
    const data = await load();
    expect(data.ownerBalance).toBe(usdc(4));
    expect(data.vaultBalance).toBe(usdc(46));
  });

  it("rejects withdrawing more than the vault holds with the token program's reason", { timeout: STEP_TIMEOUT }, async () => {
    const msg = await rejected(await withdrawInstructions(program, owner.publicKey, USDC_MINT, usdc(1000)));
    expect(msg).toBe("Not enough USDC in the source account.");
  });

  it("updates the policy, and the program rejects per-payment above daily", { timeout: STEP_TIMEOUT }, async () => {
    await send("set-policy", [
      await setPolicyIx(program, owner.publicKey, policy({ perTxLimit: usdc(6), dailyLimit: usdc(30), allowedPayees: [payeeA, payeeB] })),
    ]);
    const data = await load();
    expect(data.vault!.perTxLimit).toBe(usdc(6));
    expect(data.vault!.dailyLimit).toBe(usdc(30));
    expect(keys(data.vault!.allowedPayees)).toEqual(keys([payeeA, payeeB]));

    const msg = await rejected([await setPolicyIx(program, owner.publicKey, policy({ perTxLimit: usdc(31), dailyLimit: usdc(30) }))]);
    expect(msg).toBe("Limits must satisfy 0 < per_tx_limit <= daily_limit");
  });

  it("pauses and resumes the agent; the vault has no receipts yet", { timeout: STEP_TIMEOUT }, async () => {
    await send("pause", [await setPausedIx(program, owner.publicKey, true)]);
    expect((await load()).vault!.paused).toBe(true);
    await send("resume", [await setPausedIx(program, owner.publicKey, false)]);
    const data = await load();
    expect(data.vault!.paused).toBe(false);
    expect(data.receipts).toEqual([]);
    console.log("owner:", owner.publicKey.toBase58(), "vault:", data.vault!.address.toBase58());
    console.log("signatures:", JSON.stringify(signatures));
  });
});
