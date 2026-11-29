// Server-only configuration from environment variables. Never import this from a component.
// Problems are reported by variable NAME only, never with any part of a value.
import { Keypair, PublicKey } from "@solana/web3.js";

export interface PaidApiConfig {
  payee: string;
  hmacSecret: string;
}

export interface AgentConfig extends PaidApiConfig {
  agent: Keypair;
  anthropicApiKey: string;
}

export type ConfigResult<T> = { ok: true; config: T } | { ok: false; missing: string[] };

type Env = Record<string, string | undefined>;

const value = (env: Env, name: string): string | null => {
  const text = env[name]?.trim();
  return text && text !== "replace-me" ? text : null;
};

function parsePayee(env: Env): string | null {
  const text = value(env, "PAID_API_PAYEE");
  if (!text) return null;
  try {
    return new PublicKey(text).toBase58();
  } catch {
    return null;
  }
}

/** A JSON array of the 64 secret key bytes, as `solana-keygen` writes it. */
export function parseAgentKey(env: Env): Keypair | null {
  const text = value(env, "AGENT_SECRET_KEY");
  if (!text) return null;
  try {
    const bytes: unknown = JSON.parse(text);
    if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) {
      return null;
    }
    return Keypair.fromSecretKey(Uint8Array.from(bytes));
  } catch {
    return null; // the parse error could quote the value, so it is dropped
  }
}

function parseSecret(env: Env): string | null {
  const text = value(env, "QUOTE_HMAC_SECRET");
  return text && text.length >= 32 ? text : null;
}

export function paidApiConfig(env: Env = process.env): ConfigResult<PaidApiConfig> {
  const payee = parsePayee(env);
  const hmacSecret = parseSecret(env);
  if (payee && hmacSecret) return { ok: true, config: { payee, hmacSecret } };
  return {
    ok: false,
    missing: [...(payee ? [] : ["PAID_API_PAYEE"]), ...(hmacSecret ? [] : ["QUOTE_HMAC_SECRET"])],
  };
}

export function agentConfig(env: Env = process.env): ConfigResult<AgentConfig> {
  const paid = paidApiConfig(env);
  const agent = parseAgentKey(env);
  const anthropicApiKey = value(env, "ANTHROPIC_API_KEY");
  if (paid.ok && agent && anthropicApiKey) return { ok: true, config: { ...paid.config, agent, anthropicApiKey } };
  return {
    ok: false,
    missing: [
      ...(paid.ok ? [] : paid.missing),
      ...(agent ? [] : ["AGENT_SECRET_KEY"]),
      ...(anthropicApiKey ? [] : ["ANTHROPIC_API_KEY"]),
    ],
  };
}
