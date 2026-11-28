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

export function describeError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (/WalletNotConnected/.test(name)) return "Connect your wallet first.";
  if (/User rejected|rejected the request/i.test(errorText(err))) return "You rejected the request in your wallet.";

  const code = customErrorCode(err);
  if (code !== undefined) {
    const isTokenProgram = /Tokenkeg|token program/i.test(errorText(err)) && code < 100;
    const msg =
      (isTokenProgram ? TOKEN_ERRORS.get(code) : undefined) ??
      PROGRAM_ERRORS.get(code) ??
      ANCHOR_ERRORS.get(code) ??
      TOKEN_ERRORS.get(code);
    if (msg) return msg;
    return `Transaction failed with error code ${code}.`;
  }
  if (/Blockhash not found|block height exceeded/i.test(errorText(err))) {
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
