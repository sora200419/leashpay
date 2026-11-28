// Public, build-time configuration of the LeashPay devnet deployment (NEXT_PUBLIC_* values are not secrets).
import { clusterApiUrl, type ConnectionConfig, PublicKey } from "@solana/web3.js";

import idl from "./leash_vault.json";

const DEFAULT_USDC_MINT = "55Lt4YCgPQDWDuP2SC2t1RaEMiX7dEZGf9m5mgcUFp4W";
export const RPC_TIMEOUT_MS = 15_000;

// Literal process.env.NEXT_PUBLIC_* reads so Next inlines them into the browser bundle.
export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || clusterApiUrl("devnet");
const mintText = process.env.NEXT_PUBLIC_USDC_MINT || DEFAULT_USDC_MINT;
const programIdText = process.env.NEXT_PUBLIC_PROGRAM_ID || idl.address;

function parseAddress(text: string): PublicKey | null {
  try {
    return new PublicKey(text);
  } catch {
    return null;
  }
}

const parsedMint = parseAddress(mintText);
export const USDC_MINT: PublicKey = parsedMint ?? PublicKey.default;

/**
 * The wallet adapter picks the chain Phantom signs for from the RPC URL: only a URL containing the word
 * "devnet" maps to solana:devnet (anything unknown maps to mainnet). Refuse any other URL, so the wallet,
 * the Devnet badge and the explorer links can never disagree.
 */
export function rpcNetworkError(url: string): string | null {
  // Same order as getChainForEndpoint in @solana/wallet-standard-util 1.2.0.
  return !url.includes("https://api.mainnet-beta.solana.com") && /\bdevnet\b/i.test(url)
    ? null
    : "NEXT_PUBLIC_SOLANA_RPC_URL must be a Solana devnet RPC whose URL contains the word devnet. LeashPay runs on devnet only.";
}

/** A message the UI shows instead of the dashboard when the deployment is misconfigured. */
export const CONFIG_ERROR: string | null =
  parsedMint === null
    ? "NEXT_PUBLIC_USDC_MINT is not a valid Solana address. Fix it in the app's environment and rebuild."
    : programIdText !== idl.address
      ? `NEXT_PUBLIC_PROGRAM_ID (${programIdText}) does not match the program this app was built for (${idl.address}).`
      : rpcNetworkError(RPC_URL);

/** Every RPC call gives up after RPC_TIMEOUT_MS, so a stuck devnet node shows an error instead of spinning. */
export const CONNECTION_CONFIG: ConnectionConfig = {
  commitment: "confirmed",
  fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(RPC_TIMEOUT_MS) }),
};

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`;
}

export function explorerAddressUrl(address: PublicKey | string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(address.toString())}?cluster=devnet`;
}
