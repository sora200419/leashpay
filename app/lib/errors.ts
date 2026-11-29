// API error codes and the response shape every route uses: { "error": { "code", "message" } }.
// Messages are fixed strings written here or by the route: never text from a third-party error object.

export const API_ERRORS = {
  // paid API
  PAYMENT_REQUIRED: { status: 402, message: "Pay the quote, then retry with the payment proof." },
  INVALID_PAYMENT: { status: 400, message: "The x-payment header is not a valid payment proof." },
  INVALID_QUOTE: { status: 403, message: "This quote was not issued by this server, or it was changed." },
  QUOTE_EXPIRED: { status: 402, message: "This quote has expired. Request a new one." },
  PAYMENT_NOT_FOUND: { status: 402, message: "The payment transaction is not visible yet. Retry with the same proof." },
  PAYMENT_FAILED: { status: 402, message: "The payment transaction failed on-chain." },
  NOT_A_PAYMENT: { status: 402, message: "The transaction has no LeashPay agent_pay instruction." },
  WRONG_QUOTE: { status: 402, message: "The payment was made for a different quote." },
  WRONG_AMOUNT: { status: 402, message: "The payment amount does not match the quote." },
  WRONG_MINT: { status: 402, message: "The payment used a different token than the quote." },
  WRONG_PAYEE: { status: 402, message: "The payment went to a different wallet than the quote names." },
  WRONG_RECEIPT: { status: 402, message: "The transaction's receipt account does not match the payment." },
  RECEIPT_NOT_FOUND: { status: 503, message: "The payment receipt is not readable yet. Retry with the same proof." },
  RPC_UNAVAILABLE: { status: 503, message: "The Solana devnet RPC did not answer. Retry with the same proof." },
  // agent route
  RATE_LIMITED: { status: 429, message: "Too many requests. Wait a moment and try again." },
  REQUEST_TOO_LARGE: { status: 413, message: "The request is too large." },
  INVALID_REQUEST: { status: 400, message: "The request body is not valid." },
  UNAUTHORIZED: { status: 401, message: "Sign the agent console message with the vault owner's wallet." },
  VAULT_NOT_FOUND: { status: 404, message: "This wallet has no LeashPay vault yet." },
  AGENT_NOT_REGISTERED: { status: 403, message: "This vault's agent is not the demo agent." },
  VAULT_MINT_MISMATCH: { status: 403, message: "This vault holds a different token than the paid API charges." },
  NOT_CONFIGURED: { status: 503, message: "The server is not configured." },
  // streamed agent errors
  CLAUDE_UNAVAILABLE: { status: 502, message: "The Claude API call failed." },
  AGENT_REFUSED: { status: 422, message: "Claude declined this request." },
  AGENT_TRUNCATED: { status: 502, message: "The agent's answer was cut off." },
  AGENT_STEP_LIMIT: { status: 504, message: "The agent reached its step or time limit and stopped." },
  AGENT_FAILED: { status: 500, message: "The agent run failed." },
} as const;

export type ApiErrorCode = keyof typeof API_ERRORS;

export function apiError(code: ApiErrorCode, message?: string, extra?: Record<string, unknown>, headers?: HeadersInit): Response {
  const { status, message: fallback } = API_ERRORS[code];
  return Response.json({ error: { code, message: message ?? fallback }, ...extra }, { status, headers });
}
