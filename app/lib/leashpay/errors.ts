// Turns wallet, RPC and program errors into one short message a person can act on.
// Never returns raw error objects or stacks: only a mapped message, or the error's name + first line.
import idl from "./leash_vault.json";

const PROGRAM_ERRORS = new Map<number, string>(idl.errors.map((e) => [e.code, e.msg]));

// Anchor framework errors the owner UI can hit (anchor-lang-error 1.2.2 codes).
const ANCHOR_ERRORS = new Map<number, string>([
  [2001, "This wallet is not the vault's agent (or the vault's mint does not match)."],
  [2006, "This wallet does not own this vault."],
  [2009, "That is not the vault's token account."],
  [2014, "The token account holds a different token than the vault."],
  [2015, "The token account belongs to a different wallet."],
  [3012, "The vault does not exist yet."],
]);

// SPL Token program errors (spl-token TokenError enum).
const TOKEN_ERRORS = new Map<number, string>([
  [1, "Not enough USDC in the source account."],
  [3, "The token accounts use different mints."],
  [4, "The token account belongs to a different wallet."],
]);

/** Extracts a custom error code from Anchor, web3.js simulation or wallet errors. */
export function customErrorCode(err: unknown): number | undefined {
  const text = errorText(err);
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (hex) return parseInt(hex[1], 16);
  const num = /(?:Error Number: |"Custom":\s?|Custom\()(\d+)/.exec(text);
  if (num) return Number(num[1]);
  return undefined;
}

const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

// System program errors (SystemError enum) the owner UI can hit when creating the vault or a token account.
const SYSTEM_ERRORS = new Map<number, string>([
  [0, "That account already exists. If you just created your vault, refresh the page."],
  [
    1,
    "Your wallet does not have enough devnet SOL for this transaction (fee and account rent). Get some at faucet.solana.com, then try again.",
  ],
]);

/** The program that raised the custom error. The first "Program X failed" log line is the innermost failure. */
function failingProgram(err: unknown): string | undefined {
  return /Program (\w{32,44}) failed: custom program error: 0x[0-9a-f]+/i.exec(errorText(err))?.[1];
}

export function describeError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  // Sent but not confirmed: the message (set in chain.ts) says to check the explorer, never "try again".
  if (name === "TransactionOutcomeUnknownError") return (err as Error).message;
  if (/WalletNotConnected/.test(name)) return "Connect your wallet first.";
  if (/User rejected|rejected the request/i.test(errorText(err))) return "You rejected the request in your wallet.";

  const code = customErrorCode(err);
  if (code !== undefined) {
    // Error codes overlap between programs (1 = token "insufficient funds" = system "not enough SOL"),
    // so the program that failed decides the meaning when the logs name it.
    const program = failingProgram(err);
    if (program === SYSTEM_PROGRAM) {
      return SYSTEM_ERRORS.get(code) ?? `The System program rejected the transaction (error ${code}).`;
    }
    if (program === TOKEN_PROGRAM) {
      return TOKEN_ERRORS.get(code) ?? `The token program rejected the transaction (error ${code}).`;
    }
    const isTokenProgram = /Tokenkeg|token program/i.test(errorText(err)) && code < 100;
    const msg =
      (isTokenProgram ? TOKEN_ERRORS.get(code) : undefined) ??
      PROGRAM_ERRORS.get(code) ??
      ANCHOR_ERRORS.get(code) ??
      TOKEN_ERRORS.get(code);
    if (msg) return msg;
    return `Transaction failed with error code ${code}.`;
  }
  // Simulation from a fee payer with no SOL. Devnet answers "InvalidAccountForFee" for a wallet that
  // has never held SOL (seen 2026-11-28); the other two are the documented variants.
  // The fee was payable but a new account (vault, token account) would leave the payer below rent.
  if (/InsufficientFundsForRent/.test(errorText(err))) return SYSTEM_ERRORS.get(1)!;
  if (/"InvalidAccountForFee"|"AccountNotFound"|InsufficientFundsForFee/.test(errorText(err))) {
    return "Your wallet has no devnet SOL to pay the fee. Get some at faucet.solana.com, then try again.";
  }
  if (/Blockhash not found|BlockhashNotFound|block height exceeded/i.test(errorText(err))) {
    return "The transaction expired before it was confirmed. Please try again.";
  }
  if (/fetch failed|Failed to fetch|429|timed? ?out/i.test(errorText(err))) {
    return "The Solana devnet RPC did not answer. Please try again in a moment.";
  }
  return sanitize(err);
}

/** Name + first line only, so request data, headers or keys inside error objects never leak. */
export function sanitize(err: unknown): string {
  if (err instanceof Error) {
    const first = (err.message || "").split("\n")[0].slice(0, 200);
    return first ? `${err.name}: ${first}` : err.name;
  }
  return "Unexpected error.";
}

function errorText(err: unknown): string {
  if (err instanceof Error) {
    const logs = (err as { logs?: unknown }).logs;
    return `${err.name} ${err.message} ${Array.isArray(logs) ? logs.join("\n") : ""}`;
  }
  return typeof err === "string" ? err : "";
}
