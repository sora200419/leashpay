// The product the paid API sells in the demo. Written sample text, clearly labelled: not market data.
export interface Report {
  title: string;
  notice: string;
  generatedAt: string;
  sections: { heading: string; body: string }[];
}

export function demoReport(nowMs: number): Report {
  return {
    title: "Solana DeFi report (demo sample)",
    notice: "Sample text for the LeashPay demo. Not real market data and not financial advice.",
    generatedAt: new Date(nowMs).toISOString(),
    sections: [
      {
        heading: "Stablecoin payments",
        body: "Agents paying for APIs need small, frequent stablecoin transfers with hard spending limits.",
      },
      {
        heading: "Risk to watch",
        body: "A prompt-injected agent with a full wallet key can lose everything; a vault with on-chain caps limits the loss.",
      },
      {
        heading: "What this payment proves",
        body: "This data was released only after the server read your agent_pay transaction and its receipt account from devnet.",
      },
    ],
  };
}
