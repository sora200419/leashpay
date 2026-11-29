// Server only (node:crypto): checks the owner's console authorization.
import { createPublicKey, verify } from "node:crypto";

import { PublicKey } from "@solana/web3.js";

import { AUTH_TTL_SECONDS, authorizationMessage, type ConsoleAuthorization } from "./auth";

/** DER header of an ed25519 SubjectPublicKeyInfo; the 32 raw key bytes follow. */
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
/** Allowed difference between the browser's and the server's clock. */
const CLOCK_SKEW_SECONDS = 300;

/** The owner who signed, or `null` if the signature is wrong, expired or valid for too long. */
export function authorizedOwner(auth: ConsoleAuthorization, nowSec: number): PublicKey | null {
  if (auth.expiresAt <= nowSec || auth.expiresAt > nowSec + AUTH_TTL_SECONDS + CLOCK_SKEW_SECONDS) return null;
  try {
    const owner = new PublicKey(auth.owner);
    const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, owner.toBuffer()]), format: "der", type: "spki" });
    const message = Buffer.from(authorizationMessage(auth.owner, auth.expiresAt), "utf8");
    return verify(null, message, key, Buffer.from(auth.signature, "base64")) ? owner : null;
  } catch {
    return null; // not an address or not a key
  }
}
