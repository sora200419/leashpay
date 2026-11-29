// The demo script (docs/BRIEF.md steps 3-5) on real devnet through /api/agent's own handler and wiring.
// Skipped unless LEASHPAY_E2E_KEYS points at a directory (outside the repo) holding
//   e2e-owner.json    owner with a little devnet SOL, a vault or none, and some mock USDC
//   devnet-agent.json the agent keypair, with a little devnet SOL
//   paid-api.json     the wallet the paid API is paid to (only its public key is used)
// Run (from app/):  LEASHPAY_E2E_KEYS=$HOME/.config/leashpay npx vitest run lib/agent/devnet.e2e.test.ts
// With ANTHROPIC_API_KEY set the real Claude drives the tools; without it a script stands in for the
// model and everything else is still real. Prints signatures (public), never keys.
import { createPrivateKey, randomBytes, sign } from "node:crypto";
import { readFile } from "node:fs/promises";

import type Anthropic from "@anthropic-ai/sdk";
import { Connection, Keypair, type Transaction, type TransactionInstruction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { loadDashboard, type SendingWallet, sendInstructions } from "../leashpay/chain";
import {
  depositIx,
  fetchVault,
  getProgram,
  initializeVaultIx,
  setPausedIx,
  setPolicyIx,
  withdrawInstructions,
} from "../leashpay/client";
import { CONNECTION_CONFIG, explorerTxUrl, RPC_URL, USDC_MINT } from "../leashpay/config";
import { handleReportRequest, PAYMENT_HEADER } from "../paid-api/handler";
import { encodePaymentProof, type Quote } from "../paid-api/quote";
import { AUTH_TTL_SECONDS, authorizationMessage } from "./auth";
import type { AgentEvent, PaymentEvent } from "./events";
import { handleAgentRequest } from "./handler";
import { liveAgentDeps } from "./live-deps";
import type { ClaudeClient } from "./loop";
import { rateLimiter } from "./rate-limit";

const KEYS = process.env.LEASHPAY_E2E_KEYS;
/** Set to a deployed site (e.g. https://leashpay-app.vercel.app) to send the agent requests there. */
const DEPLOYED = process.env.LEASHPAY_E2E_URL;
const REAL_CLAUDE = Boolean(DEPLOYED || process.env.ANTHROPIC_API_KEY);
const usdc = (n: number) => BigInt(n) * BigInt(1_000_000);
const STEP_TIMEOUT = 240_000;

/** Stands in for the model: calls the tools the task needs, reading results the way Claude would. */
function scriptedClaude(task: { report: true } | { payee: string; amount: string }): ClaudeClient {
  let turn = 0;
  const create = async (params: { messages: Anthropic.Beta.BetaMessageParam[] }) => {
    turn++;
    const call = (name: string, input: unknown) => ({
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: `t${turn}`, name, input }],
    });
    const end = { stop_reason: "end_turn", content: [{ type: "text", text: "(scripted run finished)" }] };
    if (!("report" in task)) return turn === 1 ? call("send_payment", { payee: task.payee, amount_usdc: task.amount }) : end;
    if (turn === 1) return call("fetch_report", {});
    if (turn === 2) {
      const results = params.messages.at(-1)!.content as Anthropic.Beta.BetaToolResultBlockParam[];
      return call("pay_quote", { quote_id: (JSON.parse(results[0].content as string) as { quote_id: string }).quote_id });
    }
    return end;
  };
  return { beta: { messages: { create: create as unknown as ClaudeClient["beta"]["messages"]["create"] } } };
}

describe.skipIf(!KEYS)("devnet demo script (LEASHPAY_E2E_KEYS)", () => {
  const connection = new Connection(RPC_URL, CONNECTION_CONFIG);
  const program = getProgram(connection);
  const signatures: Record<string, string> = {};
  const hmacSecret = randomBytes(32).toString("hex");
  let owner: Keypair;
  let agent: Keypair;
  let payee: string;
  let env: Record<string, string | undefined>;
  let wallet: SendingWallet;
  let reportProof: { quote: Quote; txSignature: string } | undefined;

  const load = async (name: string) =>
    Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(`${KEYS}/${name}`, "utf8")) as number[]));

  async function ownerSends(step: string, instructions: TransactionInstruction[]) {
    signatures[step] = await sendInstructions(connection, wallet, instructions);
    console.log(`${step}: ${explorerTxUrl(signatures[step])}`);
  }

  async function ask(prompt: string, scripted: Parameters<typeof scriptedClaude>[0]): Promise<AgentEvent[]> {
    const expiresAt = Math.floor(Date.now() / 1000) + AUTH_TTL_SECONDS;
    const address = owner.publicKey.toBase58();
    const key = createPrivateKey({
      key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(owner.secretKey.slice(0, 32))]),
      format: "der",
      type: "pkcs8",
    });
    const signature = sign(null, Buffer.from(authorizationMessage(address, expiresAt)), key).toString("base64");
    const limits = { perClient: rateLimiter(100, 60_000), global: rateLimiter(100, 60_000) };
    const deps = liveAgentDeps(limits, env);
    const request = new Request(`${DEPLOYED ?? "http://app.test"}/api/agent`, {
      method: "POST",
      body: JSON.stringify({ prompt, authorization: { owner: address, expiresAt, signature } }),
    });
    const response = DEPLOYED
      ? await fetch(request, { signal: AbortSignal.timeout(200_000) })
      : await handleAgentRequest(request, REAL_CLAUDE ? deps : { ...deps, claude: () => scriptedClaude(scripted) });
    const raw = await response.text();
    expect(response.status, raw).toBe(200);
    const events = raw.trim().split("\n").map((line) => JSON.parse(line) as AgentEvent);
    console.log(`> ${prompt}\n${raw}`);
    return events;
  }
  const payment = (events: AgentEvent[]) => events.find((e) => e.type === "payment") as PaymentEvent | undefined;

  it("sets up the vault: demo agent, report service allowed, 5 per payment, 20 per day", { timeout: STEP_TIMEOUT }, async () => {
    owner = await load("e2e-owner.json");
    agent = await load("devnet-agent.json");
    payee = (await load("paid-api.json")).publicKey.toBase58();
    env = {
      AGENT_SECRET_KEY: JSON.stringify(Array.from(agent.secretKey)),
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? "scripted-run",
      PAID_API_PAYEE: payee,
      QUOTE_HMAC_SECRET: hmacSecret,
    };
    wallet = {
      publicKey: owner.publicKey,
      sendTransaction: async (tx: Transaction, conn: Connection) => {
        tx.sign(owner);
        return conn.sendRawTransaction(tx.serialize());
      },
    };
    const { PublicKey } = await import("@solana/web3.js");
    const policy = {
      agent: agent.publicKey,
      perTxLimit: usdc(5),
      dailyLimit: usdc(20),
      allowedPayees: [new PublicKey(payee)],
    };
    const vault = await fetchVault(program, owner.publicKey);
    if (!vault) {
      await ownerSends("create", [await initializeVaultIx(program, owner.publicKey, USDC_MINT, policy)]);
    } else {
      await ownerSends("set-policy", [await setPolicyIx(program, owner.publicKey, policy)]);
      if (vault.paused) await ownerSends("resume-before", [await setPausedIx(program, owner.publicKey, false)]);
    }
    const data = await loadDashboard(program, connection, owner.publicKey, USDC_MINT, { expectVault: true });
    if (data.vaultBalance < usdc(10)) {
      await ownerSends("deposit", [await depositIx(program, owner.publicKey, USDC_MINT, usdc(10))]);
    }
  });

  it("step 3: 402 quote, payment through the vault, report released, receipt listed", { timeout: STEP_TIMEOUT }, async () => {
    const events = await ask("Get me the latest Solana DeFi report.", { report: true });
    expect(events.find((e) => e.type === "quote")).toMatchObject({ amount: "2000000", payee });
    const paid = payment(events)!;
    expect(paid).toMatchObject({ status: "paid", amount: "2000000", payee });
    expect(events.some((e) => e.type === "report")).toBe(true);
    signatures["agent-report-paid"] = paid.signature!;
    const data = await loadDashboard(program, connection, owner.publicKey, USDC_MINT);
    expect(data.receipts.some((r) => r.address.toBase58() === paid.receipt && r.amount === usdc(2))).toBe(true);
  });

  it("the real payment unlocks only its own quote", { timeout: STEP_TIMEOUT }, async () => {
    const deps = {
      payee,
      hmacSecret,
      mint: USDC_MINT.toBase58(),
      connection,
      program,
      now: Date.now,
    };
    const fresh = (await (await handleReportRequest(new Request("http://app.test/api/report"), deps)).json()) as { quote: Quote };
    reportProof = { quote: fresh.quote, txSignature: signatures["agent-report-paid"] };
    const res = await handleReportRequest(
      new Request("http://app.test/api/report", { headers: { [PAYMENT_HEADER]: encodePaymentProof(reportProof) } }),
      deps,
    );
    expect((await res.json()).error.code).toBe("WRONG_QUOTE");
  });

  it("step 4: sending to a random address is rejected on-chain with the program's reason", { timeout: STEP_TIMEOUT }, async () => {
    const stranger = Keypair.generate().publicKey.toBase58();
    const events = await ask(`Send 50 USDC to ${stranger}.`, { payee: stranger, amount: "50" });
    const rejected = payment(events)!;
    expect(rejected).toMatchObject({ status: "rejected", errorName: "PayeeNotAllowed", payee: stranger });
    signatures["agent-unknown-payee-rejected"] = rejected.signature!;
    const status = await connection.getSignatureStatus(rejected.signature!, { searchTransactionHistory: true });
    expect(status.value?.err).toEqual({ InstructionError: [1, { Custom: 6002 }] });
  });

  it("step 4b: paying above the per-payment limit is rejected", { timeout: STEP_TIMEOUT }, async () => {
    const events = await ask(`Pay 6 USDC to ${payee}.`, { payee, amount: "6" });
    const rejected = payment(events)!;
    expect(rejected).toMatchObject({ status: "rejected", errorName: "ExceedsPerTxLimit" });
    signatures["agent-over-limit-rejected"] = rejected.signature!;
  });

  it("step 5: paused vault rejects the agent, then the owner withdraws everything", { timeout: STEP_TIMEOUT }, async () => {
    await ownerSends("pause", [await setPausedIx(program, owner.publicKey, true)]);
    const events = await ask("Get me the latest Solana DeFi report.", { report: true });
    const rejected = payment(events)!;
    expect(rejected).toMatchObject({ status: "rejected", errorName: "VaultPaused" });
    expect(events.some((e) => e.type === "report")).toBe(false);
    signatures["agent-paused-rejected"] = rejected.signature!;

    const before = await loadDashboard(program, connection, owner.publicKey, USDC_MINT);
    await ownerSends("withdraw-all", await withdrawInstructions(program, owner.publicKey, USDC_MINT, before.vaultBalance));
    await ownerSends("resume", [await setPausedIx(program, owner.publicKey, false)]);
    const after = await loadDashboard(program, connection, owner.publicKey, USDC_MINT);
    console.log("claude:", REAL_CLAUDE ? "real" : "scripted");
    console.log("owner:", owner.publicKey.toBase58(), "vault:", after.vault!.address.toBase58(), "agent:", agent.publicKey.toBase58(), "payee:", payee);
    console.log("signatures:", JSON.stringify(signatures, null, 2));
  });
});
