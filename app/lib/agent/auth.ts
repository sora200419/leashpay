// Proof that the console user owns the vault the agent is asked to spend from: the owner wallet signs a
// short-lived message. Without it, anyone could make the demo agent spend from anyone's vault (within
// its limits). This file is shared with the browser; verification is in auth-verify.ts.

export const AUTH_TTL_SECONDS = 3600;

export interface ConsoleAuthorization {
  owner: string;
  /** Unix seconds. */
  expiresAt: number;
  /** Base64 ed25519 signature of `authorizationMessage(owner, expiresAt)`. */
  signature: string;
}

export function authorizationMessage(owner: string, expiresAt: number): string {
  return [
    "LeashPay agent console",
    "Allow the demo agent to make payments from my LeashPay vault, within its on-chain limits.",
    `Owner: ${owner}`,
    `Expires: ${new Date(expiresAt * 1000).toISOString()}`,
    "Network: devnet",
  ].join("\n");
}
