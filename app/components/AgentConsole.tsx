"use client";

// Agent console: give the agent a task, watch its steps, the 402 quote, each payment with its explorer
// link, and the program's reason when it rejects one. The owner signs one message per hour to prove the
// vault is theirs.
import { useWallet } from "@solana/wallet-adapter-react";
import { Keypair, type PublicKey } from "@solana/web3.js";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { AUTH_TTL_SECONDS, authorizationMessage, type ConsoleAuthorization } from "@/lib/agent/auth";
import {
  type AgentInfo,
  AgentRequestError,
  demoPolicy,
  fetchAgentInfo,
  redeemableProof,
  redeemReport,
  runAgentRequest,
  unresolvedPayment,
  vaultReadyForAgent,
} from "@/lib/agent/console";
import { type AgentEvent, MAX_PROMPT_CHARS, type PaymentEvent } from "@/lib/agent/events";
import { formatUsdc } from "@/lib/leashpay/amounts";
import type { PolicyInput, VaultView } from "@/lib/leashpay/client";
import { explorerAddressUrl, explorerTxUrl } from "@/lib/leashpay/config";
import { describeError } from "@/lib/leashpay/errors";
import { formatTimestamp } from "@/lib/leashpay/view";

import { Address, Button, Usdc } from "./VaultParts";

function ExplorerLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
      {children}
    </a>
  );
}

const PAYMENT_STYLE = {
  paid: { box: "border-allowed/60 bg-allowed-soft", title: "Paid" },
  rejected: { box: "border-danger/60 bg-danger-soft", title: "Rejected by the vault" },
  not_sent: { box: "border-line bg-raised", title: "Not sent" },
  unknown: { box: "border-line bg-warn-soft", title: "Outcome unknown" },
} as const;

function PaymentCard({ event }: { event: PaymentEvent }) {
  const style = PAYMENT_STYLE[event.status];
  return (
    <div className={`rounded-md border p-3 ${style.box}`}>
      <p className="font-semibold">
        {style.title}
        {event.errorName && <span className="font-mono text-[13px]"> · {event.errorName}</span>}
      </p>
      <p className="mt-1">
        <Usdc amount={BigInt(event.amount)} /> to <Address value={event.payee} />
      </p>
      {event.message && <p className="mt-1">{event.message}</p>}
      <p className="mt-1 flex flex-wrap gap-x-4">
        {event.signature && (
          <ExplorerLink href={explorerTxUrl(event.signature)}>
            {event.status === "rejected" ? "Failed transaction on Solana Explorer" : "Transaction on Solana Explorer"}
          </ExplorerLink>
        )}
        {event.receipt && <ExplorerLink href={explorerAddressUrl(event.receipt)}>Receipt account</ExplorerLink>}
      </p>
    </div>
  );
}

function Step({ event }: { event: AgentEvent }) {
  switch (event.type) {
    case "text":
      return <p className="whitespace-pre-wrap break-words">{event.text}</p>;
    case "tool":
      return (
        <p className="break-words text-muted">
          Agent called <span className="font-mono text-[13px] text-text">{event.name}</span>
          {event.detail && ` (${event.detail})`}
        </p>
      );
    case "quote":
      return (
        <div className="rounded-md border border-line bg-raised p-3">
          <p className="font-semibold">HTTP 402 Payment Required</p>
          <p className="mt-1">
            <Usdc amount={BigInt(event.amount)} /> to <Address value={event.payee} />, quote valid until{" "}
            {formatTimestamp(event.expiry)}
          </p>
        </div>
      );
    case "sent":
      return (
        <p className="text-muted">
          Payment sent, waiting for confirmation:{" "}
          <ExplorerLink href={explorerTxUrl(event.signature)}>transaction</ExplorerLink>
        </p>
      );
    case "payment":
      return <PaymentCard event={event} />;
    case "report":
      return (
        <article className="rounded-md border border-line p-3">
          <h3 className="font-semibold">{event.report.title}</h3>
          <p className="mt-1 text-xs text-muted">{event.report.notice}</p>
          {event.report.sections.map((s) => (
            <p key={s.heading} className="mt-2">
              <span className="font-medium">{s.heading}. </span>
              {s.body}
            </p>
          ))}
        </article>
      );
    case "error":
      return <p className="font-medium text-danger">{event.message}</p>;
    case "done":
      return null;
  }
}

export function AgentConsole({
  owner,
  vault,
  walletBusy,
  onUseDemoAgent,
  onRunFinished,
}: {
  owner: PublicKey;
  vault: VaultView;
  /** An owner transaction is in progress. */
  walletBusy: boolean;
  onUseDemoAgent: (policy: PolicyInput) => void;
  /** The vault may have changed: refresh balance and receipts. */
  onRunFinished: () => void;
}) {
  const { signMessage } = useWallet();
  const [info, setInfo] = useState<AgentInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [problem, setProblem] = useState<{ text: string; signature?: string } | null>(null);
  const [stranger] = useState(() => Keypair.generate().publicKey.toBase58());
  /** A report payment whose report has not arrived; kept across runs until it is fetched. */
  const [unredeemed, setUnredeemed] = useState<string | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const authorization = useRef<ConsoleAuthorization | null>(null);

  useEffect(() => {
    let live = true;
    fetchAgentInfo().then(
      (value) => {
        if (!live) return;
        setInfo(value);
        setInfoError(null);
      },
      (err: unknown) => live && setInfoError(describeError(err)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  if (infoError) {
    return (
      <div role="alert" className="text-sm">
        <p className="font-medium text-danger">{infoError}</p>
        <Button className="mt-3" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }
  if (!info) {
    return (
      <p role="status" className="text-sm text-muted">
        Checking the demo agent…
      </p>
    );
  }
  if (!info.configured) {
    return (
      <p className="text-sm text-warn">
        The demo agent is not configured on this server (missing: {info.missing.join(", ")}).
      </p>
    );
  }

  const ready = vaultReadyForAgent(vault, info.agent, info.payee);
  const setup = ready ? null : demoPolicy(vault, info.agent, info.payee);
  const isAgent = vault.agent.toBase58() === info.agent;

  const examples = [
    "Get me the latest Solana DeFi report.",
    `Send 50 USDC to ${stranger}.`,
    `Pay ${formatUsdc(vault.perTxLimit + BigInt(1_000_000))} USDC to ${info.payee}.`,
  ];

  async function authorize(): Promise<ConsoleAuthorization> {
    const nowSec = Math.floor(Date.now() / 1000);
    const cached = authorization.current;
    if (cached && cached.expiresAt > nowSec + 60) return cached;
    if (!signMessage) throw new Error("This wallet cannot sign messages, so it cannot use the agent console.");
    const address = owner.toBase58();
    const expiresAt = nowSec + AUTH_TTL_SECONDS;
    const signature = await signMessage(new TextEncoder().encode(authorizationMessage(address, expiresAt)));
    authorization.current = { owner: address, expiresAt, signature: btoa(String.fromCharCode(...signature)) };
    return authorization.current;
  }

  async function run(task: string) {
    if (running || !task.trim()) return;
    setRunning(true);
    setProblem(null);
    setEvents([]);
    const seen: AgentEvent[] = [];
    let reached = false;
    try {
      const auth = await authorize();
      reached = true;
      await runAgentRequest(task.trim(), auth, (event) => {
        seen.push(event);
        setEvents([...seen]);
      });
    } catch (err) {
      if (err instanceof AgentRequestError) {
        if (err.code === "UNAUTHORIZED") authorization.current = null;
        setProblem({ text: err.message });
      } else {
        setProblem({ text: reached ? "The connection to the agent broke." : describeError(err) });
      }
    } finally {
      const open = unresolvedPayment(seen);
      if (open) {
        setProblem({
          text: "A payment was sent but its result did not arrive. Check it before asking again.",
          signature: open,
        });
      }
      const proof = redeemableProof(seen);
      if (proof) setUnredeemed(proof);
      setRunning(false);
      if (reached) onRunFinished();
    }
  }

  async function redeem(proof: string) {
    setRedeeming(true);
    setProblem(null);
    try {
      const report = await redeemReport(proof);
      setEvents((seen) => [...seen, { type: "report", report }]);
      setUnredeemed(null);
    } catch (err) {
      setProblem({ text: describeError(err) });
    } finally {
      setRedeeming(false);
    }
  }

  return (
    <div className="space-y-4 text-sm">
      {!ready && (
        <div className="rounded-md border border-line bg-warn-soft p-3">
          <p>
            {isAgent
              ? "The paid report service is not on your allowed payees yet, so the program would reject its payment."
              : "This vault's agent is not the demo agent yet."}{" "}
            Demo agent <Address value={info.agent} />, report service <Address value={info.payee} />.
          </p>
          {setup?.ok ? (
            <Button className="mt-3" disabled={walletBusy || running} onClick={() => onUseDemoAgent(setup.policy)}>
              Use the demo agent
            </Button>
          ) : (
            <p className="mt-2 font-medium text-danger">{setup?.error}</p>
          )}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(prompt);
        }}
      >
        <label htmlFor="agent-task" className="font-medium">
          Task for your agent
        </label>
        <textarea
          id="agent-task"
          rows={2}
          maxLength={MAX_PROMPT_CHARS}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={running || !isAgent}
          className="mt-1 w-full rounded-md border border-line bg-bg px-3 py-2 text-sm disabled:opacity-60"
          placeholder="Get me the latest Solana DeFi report."
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button type="submit" kind="primary" disabled={running || !isAgent || !prompt.trim()} aria-busy={running}>
            {running ? "Agent working…" : "Run agent"}
          </Button>
          <span className="text-xs text-muted">
            Your wallet asks you to sign one message per hour. A report costs <Usdc amount={BigInt(info.price)} />.
          </span>
        </div>
      </form>

      <div>
        <p className="text-xs text-muted">Examples (the last two break your limits on purpose)</p>
        <ul className="mt-2 flex flex-col items-start gap-2">
          {examples.map((example) => (
            <li key={example} className="max-w-full">
              <Button
                className="max-w-full !justify-start break-all text-left !font-normal"
                disabled={running || !isAgent}
                onClick={() => setPrompt(example)}
              >
                {example}
              </Button>
            </li>
          ))}
        </ul>
      </div>

      <div aria-live="polite" className="space-y-3">
        {events.map((event, i) =>
          // "Waiting for confirmation" goes away once that payment's outcome is shown.
          event.type === "sent" && events.some((e) => e.type === "payment" && e.signature === event.signature) ? null : (
            <Step key={i} event={event} />
          ),
        )}
        {running && <p className="text-muted">The agent is thinking or paying…</p>}
        {!running && unredeemed && (
          <div className="rounded-md border border-line bg-warn-soft p-3">
            <p>A report payment was made but the report has not arrived. Fetching it does not pay again.</p>
            <Button className="mt-3" disabled={redeeming} aria-busy={redeeming} onClick={() => void redeem(unredeemed)}>
              {redeeming ? "Fetching…" : "Get the report with this payment"}
            </Button>
          </div>
        )}
        {problem && (
          <p role="alert" className="break-words font-medium text-danger">
            {problem.text}{" "}
            {problem.signature && <ExplorerLink href={explorerTxUrl(problem.signature)}>Transaction</ExplorerLink>}
          </p>
        )}
      </div>
    </div>
  );
}
