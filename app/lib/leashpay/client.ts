// Owner-side client for the leash_vault program: instruction builders (no network access) and reads.
// All accounts are passed explicitly (accountsStrict), derived the same way the program checks them.
import { AnchorProvider, BN, Program } from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { type Connection, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";

import type { LeashVault } from "./leash_vault";
import idlJson from "./leash_vault.json";
import { receiptAddress, vaultAddress, vaultTokenAddress } from "./pda";

export const SECONDS_PER_DAY = 86_400;
export type LeashProgram = Program<LeashVault>;
/** The wallet interface AnchorProvider expects (the package's exported `Wallet` is the Node keypair class). */
export type AnchorWallet = ConstructorParameters<typeof AnchorProvider>[1];

/** A wallet that can only be used for reads; signing throws. */
const READ_ONLY_WALLET: AnchorWallet = {
  publicKey: PublicKey.default,
  signTransaction: () => Promise.reject(new Error("Read-only client cannot sign")),
  signAllTransactions: () => Promise.reject(new Error("Read-only client cannot sign")),
};

export function getProgram(connection: Connection, wallet: AnchorWallet = READ_ONLY_WALLET): LeashProgram {
  const provider = new AnchorProvider(connection, wallet, { commitment: "confirmed" });
  return new Program<LeashVault>(idlJson as LeashVault, provider);
}

const bn = (value: bigint) => new BN(value.toString());
const big = (value: BN) => BigInt(value.toString());

export interface PolicyInput {
  agent: PublicKey;
  perTxLimit: bigint;
  dailyLimit: bigint;
  allowedPayees: PublicKey[];
}

export function initializeVaultIx(
  program: LeashProgram,
  owner: PublicKey,
  mint: PublicKey,
  policy: PolicyInput,
): Promise<TransactionInstruction> {
  const vault = vaultAddress(owner, program.programId);
  return program.methods
    .initializeVault(policy.agent, bn(policy.perTxLimit), bn(policy.dailyLimit), policy.allowedPayees)
    .accountsStrict({
      owner,
      vault,
      mint,
      vaultToken: vaultTokenAddress(vault, mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

export function depositIx(
  program: LeashProgram,
  owner: PublicKey,
  mint: PublicKey,
  amount: bigint,
): Promise<TransactionInstruction> {
  const vault = vaultAddress(owner, program.programId);
  return program.methods
    .deposit(bn(amount))
    .accountsStrict({
      owner,
      vault,
      mint,
      ownerToken: getAssociatedTokenAddressSync(mint, owner),
      vaultToken: vaultTokenAddress(vault, mint),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
}

export function withdrawIx(
  program: LeashProgram,
  owner: PublicKey,
  mint: PublicKey,
  amount: bigint,
): Promise<TransactionInstruction> {
  const vault = vaultAddress(owner, program.programId);
  return program.methods
    .withdraw(bn(amount))
    .accountsStrict({
      owner,
      vault,
      mint,
      vaultToken: vaultTokenAddress(vault, mint),
      ownerToken: getAssociatedTokenAddressSync(mint, owner),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
}

/**
 * The withdraw transaction: first create the owner's USDC account if it does not exist (idempotent,
 * the owner pays), then withdraw into it. The program requires an existing owner token account.
 */
export async function withdrawInstructions(
  program: LeashProgram,
  owner: PublicKey,
  mint: PublicKey,
  amount: bigint,
): Promise<TransactionInstruction[]> {
  return [
    createAssociatedTokenAccountIdempotentInstruction(
      owner,
      getAssociatedTokenAddressSync(mint, owner),
      owner,
      mint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    await withdrawIx(program, owner, mint, amount),
  ];
}

export function setPolicyIx(
  program: LeashProgram,
  owner: PublicKey,
  policy: PolicyInput,
): Promise<TransactionInstruction> {
  return program.methods
    .setPolicy(policy.agent, bn(policy.perTxLimit), bn(policy.dailyLimit), policy.allowedPayees)
    .accountsStrict({ owner, vault: vaultAddress(owner, program.programId) })
    .instruction();
}

export function setPausedIx(
  program: LeashProgram,
  owner: PublicKey,
  paused: boolean,
): Promise<TransactionInstruction> {
  return program.methods
    .setPaused(paused)
    .accountsStrict({ owner, vault: vaultAddress(owner, program.programId) })
    .instruction();
}

export interface AgentPayment {
  agent: PublicKey;
  /** Owner of the vault being spent from. */
  owner: PublicKey;
  mint: PublicKey;
  /** Wallet that receives the payment; the program checks it against the vault's allowlist. */
  payee: PublicKey;
  amount: bigint;
  /** 32 bytes; seeds the receipt, so the same hash can be paid only once per vault. */
  memoHash: Uint8Array;
}

/**
 * The agent's payment transaction: create the payee's token account if missing (idempotent, the agent
 * pays the rent), then `agent_pay`. If the program rejects the payment the whole transaction reverts,
 * so a rejected payee costs only the fee.
 */
export async function agentPayInstructions(
  program: LeashProgram,
  { agent, owner, mint, payee, amount, memoHash }: AgentPayment,
): Promise<TransactionInstruction[]> {
  const vault = vaultAddress(owner, program.programId);
  // allowOwnerOffCurve: a payee may be a PDA; whether it is allowed is the program's decision.
  const payeeToken = getAssociatedTokenAddressSync(mint, payee, true);
  return [
    createAssociatedTokenAccountIdempotentInstruction(
      agent,
      payeeToken,
      payee,
      mint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    await program.methods
      .agentPay(bn(amount), Array.from(memoHash))
      .accountsStrict({
        agent,
        vault,
        mint,
        vaultToken: vaultTokenAddress(vault, mint),
        payeeToken,
        receipt: receiptAddress(vault, memoHash, program.programId),
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction(),
  ];
}

export interface VaultView {
  address: PublicKey;
  owner: PublicKey;
  agent: PublicKey;
  mint: PublicKey;
  perTxLimit: bigint;
  dailyLimit: bigint;
  spentToday: bigint;
  dayStart: number;
  paused: boolean;
  allowedPayees: PublicKey[];
}

export async function fetchVault(program: LeashProgram, owner: PublicKey): Promise<VaultView | null> {
  const address = vaultAddress(owner, program.programId);
  const v = await program.account.vault.fetchNullable(address);
  if (!v) return null;
  return {
    address,
    owner: v.owner,
    agent: v.agent,
    mint: v.mint,
    perTxLimit: big(v.perTxLimit),
    dailyLimit: big(v.dailyLimit),
    spentToday: big(v.spentToday),
    dayStart: v.dayStart.toNumber(),
    paused: v.paused,
    allowedPayees: v.allowedPayees,
  };
}

export interface ReceiptView {
  address: PublicKey;
  payee: PublicKey;
  amount: bigint;
  memoHash: Uint8Array;
  paidAt: number;
}

/** All receipts of one vault, newest first. Receipt layout: 8-byte discriminator, then `vault`. */
export async function fetchReceipts(program: LeashProgram, vault: PublicKey): Promise<ReceiptView[]> {
  const rows = await program.account.receipt.all([{ memcmp: { offset: 8, bytes: vault.toBase58() } }]);
  return rows
    .map(({ publicKey, account }) => ({
      address: publicKey,
      payee: account.payee,
      amount: big(account.amount),
      memoHash: Uint8Array.from(account.memoHash),
      paidAt: account.paidAt.toNumber(),
    }))
    .sort((a, b) => b.paidAt - a.paidAt);
}

/**
 * What the program will treat as spent today at `nowSec`, and when the current window ends.
 * Mirrors `Vault::roll_day`: a new window starts once a full day has passed since `day_start`.
 */
export function dailyWindow(vault: Pick<VaultView, "dayStart" | "spentToday">, nowSec: number) {
  const elapsed = nowSec - vault.dayStart;
  if (elapsed >= SECONDS_PER_DAY) {
    const windowStart = vault.dayStart + Math.floor(elapsed / SECONDS_PER_DAY) * SECONDS_PER_DAY;
    return { spent: BigInt(0), windowEnd: windowStart + SECONDS_PER_DAY };
  }
  return { spent: vault.spentToday, windowEnd: vault.dayStart + SECONDS_PER_DAY };
}
