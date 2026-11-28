"use client";

// Solana connection (devnet RPC with a request timeout) + wallet (Wallet Standard auto-detect, so Phantom
// and other installed wallets appear without bundling adapters) + the wallet-adapter connect modal.
import type { Adapter, WalletError } from "@solana/wallet-adapter-base";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

import { CONNECTION_CONFIG, RPC_URL } from "@/lib/leashpay/config";
import { describeError } from "@/lib/leashpay/errors";

interface WalletErrorState {
  message: string | null;
  clear: () => void;
}

const WalletErrorContext = createContext<WalletErrorState>({ message: null, clear: () => {} });

/** The last wallet connection error (for example a rejected connect), already turned into a message. */
export function useWalletError(): WalletErrorState {
  return useContext(WalletErrorContext);
}

export function WalletProviders({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  // Only connection errors belong here; errors while a connected wallet signs are shown by the action
  // that sent the transaction, and must not reappear on the landing page after a disconnect.
  const onError = useCallback((error: WalletError, adapter?: Adapter) => {
    if (adapter?.connected) return;
    setMessage(describeError(error));
  }, []);
  const clear = useCallback(() => setMessage(null), []);
  const errorState = useMemo(() => ({ message, clear }), [message, clear]);

  return (
    <ConnectionProvider endpoint={RPC_URL} config={CONNECTION_CONFIG}>
      <WalletProvider wallets={[]} autoConnect onError={onError}>
        <WalletModalProvider>
          <WalletErrorContext.Provider value={errorState}>{children}</WalletErrorContext.Provider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
