import { describe, expect, it } from "vitest";

import { CONFIG_ERROR, explorerTxUrl, rpcNetworkError } from "./config";

describe("rpcNetworkError (the wallet adapter maps the RPC URL to the chain Phantom signs for)", () => {
  it("accepts devnet RPC URLs", () => {
    expect(rpcNetworkError("https://api.devnet.solana.com")).toBeNull();
    expect(rpcNetworkError("https://devnet.helius-rpc.com/?api-key=x")).toBeNull();
    expect(rpcNetworkError("https://Solana-DEVNET.example.com")).toBeNull();
  });

  it("refuses URLs the adapter would map to mainnet, testnet or localnet", () => {
    for (const url of [
      "https://api.mainnet-beta.solana.com",
      "https://api.mainnet-beta.solana.com/?devnet",
      "https://my-rpc.example.com",
      "https://devnetwork.example.com",
      "https://api.testnet.solana.com",
      "http://localhost:8899",
    ]) {
      expect(rpcNetworkError(url), url).toMatch(/devnet only/);
    }
  });

  it("the default configuration is valid", () => {
    expect(CONFIG_ERROR).toBeNull();
  });
});

describe("explorer links", () => {
  it("always point at devnet", () => {
    expect(explorerTxUrl("abc")).toBe("https://explorer.solana.com/tx/abc?cluster=devnet");
  });
});
