import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import type { VaultView } from "../leashpay/client";
import { demoPolicy, readEvents, redeemableProof, unresolvedPayment, vaultReadyForAgent } from "./console";
import type { AgentEvent } from "./events";

const key = () => Keypair.generate().publicKey;
const agent = key();
const payee = key();
const vault = (over: Partial<VaultView> = {}): VaultView => ({
  address: key(),
  owner: key(),
  agent: key(),
  mint: key(),
  perTxLimit: BigInt(5),
  dailyLimit: BigInt(20),
  spentToday: BigInt(0),
  dayStart: 0,
  paused: false,
  allowedPayees: [],
  ...over,
});

describe("demoPolicy", () => {
  it("sets the demo agent and adds the paid API, keeping limits and other payees", () => {
    const other = key();
    const before = vault({ allowedPayees: [other] });
    expect(vaultReadyForAgent(before, agent.toBase58(), payee.toBase58())).toBe(false);
    const result = demoPolicy(before, agent.toBase58(), payee.toBase58());
    expect(result.ok && result.policy).toMatchObject({ perTxLimit: BigInt(5), dailyLimit: BigInt(20) });
    expect(result.ok && result.policy.agent.equals(agent)).toBe(true);
    expect(result.ok && result.policy.allowedPayees.map(String)).toEqual([String(other), String(payee)]);
    expect(vaultReadyForAgent(vault({ agent, allowedPayees: [payee] }), agent.toBase58(), payee.toBase58())).toBe(true);
  });

  it("does not list the payee twice and refuses a sixth payee", () => {
    const listed = demoPolicy(vault({ allowedPayees: [payee] }), agent.toBase58(), payee.toBase58());
    expect(listed.ok && listed.policy.allowedPayees).toHaveLength(1);
    const full = demoPolicy(vault({ allowedPayees: [key(), key(), key(), key(), key()] }), agent.toBase58(), payee.toBase58());
    expect(full.ok).toBe(false);
  });
});

describe("redeemableProof", () => {
  const sent: AgentEvent = { type: "sent", signature: "sig1", proof: "proof1" };
  const payment = (status: "paid" | "rejected" | "unknown"): AgentEvent => ({
    type: "payment",
    status,
    amount: "1",
    payee: "p",
    signature: "sig1",
  });
  const report: AgentEvent = { type: "report", report: { title: "t", notice: "n", generatedAt: "g", sections: [] } };

  it("keeps the proof while the report is missing: paid, unknown or no outcome at all", () => {
    expect(redeemableProof([sent])).toBe("proof1");
    expect(redeemableProof([sent, payment("paid")])).toBe("proof1");
    expect(redeemableProof([sent, payment("unknown")])).toBe("proof1");
  });

  it("drops it once the report arrived or the program rejected the payment", () => {
    expect(redeemableProof([sent, payment("paid"), report])).toBeNull();
    expect(redeemableProof([sent, payment("rejected")])).toBeNull();
    expect(redeemableProof([{ type: "sent", signature: "direct" }])).toBeNull();
  });
});

describe("event stream", () => {
  it("reassembles events split across chunks", async () => {
    const text = '{"type":"text","text":"héllo"}\n{"type":"done"}\n';
    const bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
        controller.close();
      },
    });
    const seen: AgentEvent[] = [];
    await readEvents(stream, (e) => seen.push(e));
    expect(seen).toEqual([{ type: "text", text: "héllo" }, { type: "done" }]);
  });

  it("finds a sent payment whose outcome never arrived", () => {
    const sent: AgentEvent = { type: "sent", signature: "sig1" };
    expect(unresolvedPayment([sent])).toBe("sig1");
    expect(unresolvedPayment([sent, { type: "payment", status: "paid", amount: "1", payee: "p", signature: "sig1" }])).toBeNull();
    expect(unresolvedPayment([])).toBeNull();
  });
});
