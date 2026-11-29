"use client";

// Owner dashboard: connect → no vault (create form) → vault panel, actions and activity feed.
// Every action builds its instructions with lib/leashpay/client, simulates, sends through the wallet,
// and reports one Notice (explorer link on success, describeError on failure).
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { formatUsdc } from "@/lib/leashpay/amounts";
import { type DashboardData, errorSignature, keepKnownVault, loadDashboard, sendInstructions } from "@/lib/leashpay/chain";
import {
  dailyWindow,
  depositIx,
  getProgram,
  initializeVaultIx,
  setPausedIx,
  setPolicyIx,
  withdrawInstructions,
} from "@/lib/leashpay/client";
import { CONFIG_ERROR, USDC_MINT } from "@/lib/leashpay/config";
import { describeError } from "@/lib/leashpay/errors";
import { policyToForm } from "@/lib/leashpay/forms";

import { AgentConsole } from "./AgentConsole";
import { AmountForm, PolicyForm } from "./VaultForms";
import {
  ActivityFeed,
  Address,
  Button,
  LeashMeterView,
  type Notice,
  Panel,
  PausedBadge,
  PolicySummary,
  StatusBar,
  Usdc,
} from "./VaultParts";
import { useWalletError } from "./WalletProviders";

// ---- client-only values without hydration mismatches ----

const noopSubscribe = () => () => {};
/** False during the server render and hydration, true afterwards. */
function useIsClient(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

let clockSec = 0;
function subscribeClock(onChange: () => void) {
  clockSec = Math.floor(Date.now() / 1000);
  const timer = setInterval(() => {
    clockSec = Math.floor(Date.now() / 1000);
    onChange();
  }, 1000);
  return () => clearInterval(timer);
}
/** Current unix time in seconds, ticking every second; null on the server. */
function useNowSec(): number | null {
  return useSyncExternalStore<number | null>(
    subscribeClock,
    () => clockSec || null,
    () => null,
  );
}

// ---- page ----

export function Dashboard() {
  const isClient = useIsClient();
  const { publicKey } = useWallet();

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pb-32 sm:px-6">
      <Header />
      {CONFIG_ERROR ? (
        <ErrorBox title="This deployment is misconfigured" message={CONFIG_ERROR} />
      ) : isClient && publicKey ? (
        <OwnerView key={publicKey.toBase58()} owner={publicKey} />
      ) : (
        <Landing isClient={isClient} />
      )}
    </div>
  );
}

function Header() {
  return (
    <header className="flex items-center justify-between gap-4 py-5">
      <div className="flex items-center gap-3">
        <span className="text-lg font-semibold tracking-tight">LeashPay</span>
        <span className="rounded-full border border-line px-2 py-0.5 text-xs text-muted">Devnet</span>
      </div>
      <WalletButton />
    </header>
  );
}

function WalletButton() {
  const { publicKey, connecting, disconnect, disconnecting } = useWallet();
  const { setVisible } = useWalletModal();
  const isClient = useIsClient();

  if (isClient && publicKey) {
    return (
      <div className="flex items-center gap-2">
        <span className="hidden text-sm text-muted sm:inline">
          Connected <Address value={publicKey} />
        </span>
        <Button onClick={() => void disconnect()} disabled={disconnecting}>
          Disconnect
        </Button>
      </div>
    );
  }
  return (
    <Button kind="primary" onClick={() => setVisible(true)} disabled={isClient && connecting}>
      {isClient && connecting ? "Connecting…" : "Connect wallet"}
    </Button>
  );
}

function ErrorBox({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-[10px] border border-danger/60 bg-danger-soft p-5">
      <p className="font-semibold text-danger">{title}</p>
      <p className="mt-1 text-sm">{message}</p>
      {onRetry && (
        <Button className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function Landing({ isClient }: { isClient: boolean }) {
  const { wallets, connecting } = useWallet();
  const { setVisible } = useWalletModal();
  const walletError = useWalletError();
  const hasWallet = wallets.some((w) => w.adapter.readyState === WalletReadyState.Installed);

  return (
    <main className="grid flex-1 items-center gap-12 py-10 md:grid-cols-[1.1fr_1fr] md:py-20">
      <div>
        <h1 className="max-w-[16ch] text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">
          Give your AI agent a budget, not your wallet.
        </h1>
        <p className="mt-5 max-w-[56ch] text-[17px] leading-relaxed text-muted">
          LeashPay keeps USDC in a Solana vault that you own. Your agent can spend from it only up to the
          limits you set, only to payees you allow, and never while paused. The program checks every
          payment on-chain, so a confused or prompt-injected agent cannot overspend.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-4">
          <Button
            kind="primary"
            className="px-5 py-2.5 text-[15px]"
            onClick={() => {
              walletError.clear();
              setVisible(true);
            }}
            disabled={isClient && connecting}
          >
            {isClient && connecting ? "Connecting…" : "Connect wallet"}
          </Button>
          <span className="text-sm text-muted">Solana devnet, test USDC only.</span>
        </div>
        {walletError.message && (
          <p role="alert" className="mt-4 text-sm font-medium text-danger">
            {walletError.message}
          </p>
        )}
        {isClient && !hasWallet && (
          <p className="mt-4 max-w-[56ch] text-sm text-warn">
            No Solana wallet found in this browser. Install Phantom, switch it to devnet (Settings, Developer
            settings, Testnet mode), then reload this page.
          </p>
        )}
      </div>

      <figure className="rounded-[10px] border border-line bg-surface p-6" aria-label="Example vault">
        <figcaption className="mb-5 flex items-center justify-between text-sm text-muted">
          <span>Example: an agent with a 20 USDC daily leash</span>
          <PausedBadge paused={false} />
        </figcaption>
        <LeashMeterView
          spent={BigInt(7_500_000)}
          dailyLimit={BigInt(20_000_000)}
          perTxLimit={BigInt(5_000_000)}
          paused={false}
          resetsInSec={13 * 3600 + 20 * 60}
        />
      </figure>
    </main>
  );
}

// ---- connected owner ----

// Synchronous, page-wide lock: a double click, or switching wallet accounts while a prompt is open
// (which remounts OwnerView), must not start a second transaction alongside the first.
const sendLock = { busy: false };

type Action = "create" | "deposit" | "withdraw" | "policy" | "pause" | "resume";
const ACTION_TEXT: Record<Action, { pending: string; done: string }> = {
  create: { pending: "Creating your vault…", done: "Vault created." },
  deposit: { pending: "Depositing…", done: "Deposit confirmed." },
  withdraw: { pending: "Withdrawing…", done: "Withdrawal confirmed." },
  policy: { pending: "Saving the policy…", done: "Policy saved." },
  pause: { pending: "Pausing the agent…", done: "Agent paused." },
  resume: { pending: "Resuming the agent…", done: "Agent resumed." },
};

interface Loaded {
  key: number;
  data?: DashboardData;
  error?: string;
}

function OwnerView({ owner }: { owner: PublicKey }) {
  const { connection } = useConnection();
  const { sendTransaction } = useWallet();
  const program = useMemo(() => getProgram(connection), [connection]);
  const now = useNowSec();

  const [reload, setReload] = useState({ key: 0, expectVault: false });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [editingPolicy, setEditingPolicy] = useState(false);

  useEffect(() => {
    let live = true;
    loadDashboard(program, connection, owner, USDC_MINT, { expectVault: reload.expectVault }).then(
      (data) => live && setLoaded((prev) => ({ key: reload.key, data: keepKnownVault(prev?.data, data) })),
      (err: unknown) => live && setLoaded((prev) => ({ key: reload.key, data: prev?.data, error: describeError(err) })),
    );
    return () => {
      live = false;
    };
  }, [program, connection, owner, reload]);

  const refreshing = loaded?.key !== reload.key;
  const data = loaded?.data;

  async function run(action: Action, build: () => Promise<TransactionInstruction[]>): Promise<boolean> {
    if (sendLock.busy) {
      setNotice({ kind: "error", text: "Another transaction is still waiting for your wallet. Approve or reject it first." });
      return false;
    }
    sendLock.busy = true;
    setPending(action);
    setNotice({ kind: "pending", text: `${ACTION_TEXT[action].pending} Approve it in your wallet.` });
    let ok = false;
    try {
      const signature = await sendInstructions(connection, { publicKey: owner, sendTransaction }, await build());
      setNotice({ kind: "success", text: ACTION_TEXT[action].done, signature });
      ok = true;
    } catch (err) {
      setNotice({
        kind: "error",
        text: describeError(err),
        signature: errorSignature(err),
      });
    } finally {
      sendLock.busy = false;
      setPending(null);
      setReload((r) => ({ key: r.key + 1, expectVault: action === "create" && ok }));
    }
    return ok;
  }

  const statusBar = <StatusBar notice={notice} onDismiss={() => setNotice(null)} />;

  if (!data) {
    return (
      <main className="flex-1 py-8">
        {loaded?.error ? (
          <ErrorBox
            title="Could not read your vault"
            message={loaded.error}
            onRetry={() => setReload((r) => ({ key: r.key + 1, expectVault: false }))}
          />
        ) : (
          <p role="status" className="text-sm text-muted">
            Reading your vault from Solana devnet…
          </p>
        )}
        {statusBar}
      </main>
    );
  }

  const busy = pending !== null;
  const loadError = loaded?.error && (
    <ErrorBox
      title="Could not refresh your vault"
      message={`${loaded.error} The numbers below may be out of date.`}
      onRetry={() => setReload((r) => ({ key: r.key + 1, expectVault: false }))}
    />
  );

  const vault = data.vault;
  if (!vault) {
    return (
      <main className="flex-1 space-y-6 py-8">
        {loadError}
        <div className="max-w-[60ch]">
          <h1 className="text-3xl font-semibold tracking-tight">Create your agent&apos;s vault</h1>
          <p className="mt-3 text-muted">
            This wallet has no LeashPay vault yet. Choose the agent and its limits; you can change them, pause
            the agent or withdraw at any time. After creating it, deposit test USDC.
          </p>
        </div>
        <Panel title="Vault policy">
          <PolicyForm
            owner={owner}
            submitLabel="Create vault"
            busyLabel="Creating…"
            busy={pending === "create"}
            disabled={busy}
            onSubmit={(policy) => run("create", async () => [await initializeVaultIx(program, owner, USDC_MINT, policy)])}
          />
        </Panel>
        {statusBar}
      </main>
    );
  }

  const today = now === null ? null : dailyWindow(vault, now);
  const noWalletUsdc = data.ownerBalance === null || data.ownerBalance === BigInt(0);

  return (
    <main className="flex-1 space-y-6 py-8">
      {loadError}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted">Vault balance</p>
          <p className="mt-1 text-4xl font-semibold tracking-tight sm:text-5xl">
            <Usdc amount={data.vaultBalance} />
          </p>
          <p className="mt-2 text-sm text-muted">
            Vault <Address value={vault.address} /> {refreshing && <span role="status">· Refreshing…</span>}
          </p>
        </div>
        <Button onClick={() => setReload((r) => ({ key: r.key + 1, expectVault: false }))} disabled={refreshing}>
          Refresh
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Panel
            title="Today's leash"
            action={<PausedBadge paused={vault.paused} />}
          >
            <LeashMeterView
              spent={today?.spent ?? vault.spentToday}
              dailyLimit={vault.dailyLimit}
              perTxLimit={vault.perTxLimit}
              paused={vault.paused}
              resetsInSec={today && now !== null ? today.windowEnd - now : null}
            />
            <div className="mt-5 border-t border-line pt-5">
              {vault.paused ? (
                <Button
                  kind="primary"
                  disabled={busy}
                  aria-busy={pending === "resume"}
                  onClick={() => void run("resume", async () => [await setPausedIx(program, owner, false)])}
                >
                  {pending === "resume" ? "Resuming…" : "Resume agent"}
                </Button>
              ) : (
                <Button
                  kind="danger"
                  disabled={busy}
                  aria-busy={pending === "pause"}
                  onClick={() => void run("pause", async () => [await setPausedIx(program, owner, true)])}
                >
                  {pending === "pause" ? "Pausing…" : "Pause agent"}
                </Button>
              )}
              <p className="mt-2 text-xs text-muted">
                {vault.paused
                  ? "While paused, the program rejects every payment from the agent."
                  : "Pausing stops every agent payment at once. Deposits and withdrawals still work."}
              </p>
            </div>
          </Panel>

          <Panel title="Move USDC">
            <div className="grid gap-6 sm:grid-cols-2">
              <AmountForm
                label="Deposit from your wallet"
                submitLabel="Deposit"
                busyLabel="Depositing…"
                available={data.ownerBalance}
                sourceName="Your wallet"
                busy={pending === "deposit"}
                disabled={busy}
                blockedReason={
                  noWalletUsdc
                    ? "This wallet holds no LeashPay test USDC yet, so there is nothing to deposit."
                    : undefined
                }
                onSubmit={(amount) => run("deposit", async () => [await depositIx(program, owner, vault.mint, amount)])}
              />
              <AmountForm
                label="Withdraw to your wallet"
                submitLabel="Withdraw"
                busyLabel="Withdrawing…"
                available={data.vaultBalance}
                sourceName="The vault"
                busy={pending === "withdraw"}
                disabled={busy}
                blockedReason={data.vaultBalance === BigInt(0) ? "The vault is empty." : undefined}
                onSubmit={(amount) => run("withdraw", () => withdrawInstructions(program, owner, vault.mint, amount))}
              />
            </div>
          </Panel>
        </div>

        <Panel
          title="Policy"
          action={
            !editingPolicy && (
              <Button kind="quiet" disabled={busy} onClick={() => setEditingPolicy(true)}>
                Edit
              </Button>
            )
          }
        >
          {editingPolicy ? (
            <PolicyForm
              owner={owner}
              initial={policyToForm({
                agent: vault.agent,
                perTxLimit: vault.perTxLimit,
                dailyLimit: vault.dailyLimit,
                allowedPayees: vault.allowedPayees,
              })}
              submitLabel="Save policy"
              busyLabel="Saving…"
              busy={pending === "policy"}
              disabled={busy}
              onCancel={() => setEditingPolicy(false)}
              onSubmit={async (policy) => {
                const ok = await run("policy", async () => [await setPolicyIx(program, owner, policy)]);
                if (ok) setEditingPolicy(false);
                return ok;
              }}
            />
          ) : (
            <PolicySummary
              agent={vault.agent}
              perTxLimit={vault.perTxLimit}
              dailyLimit={vault.dailyLimit}
              payees={vault.allowedPayees}
            />
          )}
        </Panel>
      </div>

      <Panel title="Agent console">
        <AgentConsole
          owner={owner}
          vault={vault}
          walletBusy={busy}
          onUseDemoAgent={(policy) => void run("policy", async () => [await setPolicyIx(program, owner, policy)])}
          onRunFinished={() => {
            const refresh = () => setReload((r) => ({ key: r.key + 1, expectVault: false }));
            refresh();
            // A load-balanced RPC can list a new receipt a few seconds late.
            setTimeout(refresh, 5000);
          }}
        />
      </Panel>

      <Panel title="Activity">
        <ActivityFeed receipts={data.receipts} />
      </Panel>

      <p className="text-xs text-muted">
        Your wallet holds {data.ownerBalance === null ? "no" : formatUsdc(data.ownerBalance)} test USDC.
      </p>
      {statusBar}
    </main>
  );
}
