export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">
      <h1 className="text-4xl font-semibold tracking-tight">LeashPay</h1>
      <p className="max-w-md text-zinc-600 dark:text-zinc-400">
        On-chain spending guardrails for AI agents. Give your agent a USDC budget it can&apos;t
        overspend.
      </p>
      <p className="text-sm text-zinc-500">Solana devnet · work in progress</p>
    </main>
  );
}
