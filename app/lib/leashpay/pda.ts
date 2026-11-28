// Addresses derived exactly as the program derives them (seeds from programs/leash_vault/src/constants.rs).
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";

import idl from "./leash_vault.json";

export const PROGRAM_ID = new PublicKey(idl.address);
export const VAULT_SEED = new TextEncoder().encode("vault");
export const RECEIPT_SEED = new TextEncoder().encode("receipt");

export function vaultAddress(owner: PublicKey, programId: PublicKey = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([VAULT_SEED, owner.toBytes()], programId)[0];
}

/** The vault's token account: the associated token account of the vault PDA (off-curve owner). */
export function vaultTokenAddress(vault: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, vault, true);
}

export function receiptAddress(
  vault: PublicKey,
  memoHash: Uint8Array,
  programId: PublicKey = PROGRAM_ID,
): PublicKey {
  if (memoHash.length !== 32) throw new Error(`memo hash must be 32 bytes, got ${memoHash.length}`);
  return PublicKey.findProgramAddressSync([RECEIPT_SEED, vault.toBytes(), memoHash], programId)[0];
}
