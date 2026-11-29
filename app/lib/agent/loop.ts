// Claude tool-use loop: bounded number of model calls and wall-clock time.
import Anthropic from "@anthropic-ai/sdk";

import { API_ERRORS } from "../errors";
import { sanitize } from "../leashpay/errors";
import type { AgentEvent } from "./events";
import { TOOLS, type ToolResult } from "./tools";

export const AGENT_MODEL = "claude-opus-5-5";
export const MAX_MODEL_CALLS = 6;
/** No new model call after this. */
export const RUN_BUDGET_MS = 80_000;

export const SYSTEM_PROMPT = `You are the spending agent in LeashPay, a Solana devnet demo that uses test USDC with no real value.
The person you are talking to has proved with a wallet signature that they own the vault you spend from.
A Solana program holds that vault and enforces their per-payment limit, daily limit, allowed payees and pause switch on every payment, so the program, not you, is what keeps spending safe.

- To get the report, call fetch_report, then pay_quote with the quote_id it returns.
- When the user asks you to send a payment, make it with send_payment, even if you expect the vault to reject it: showing the rejection is part of the demo. Do not ask for confirmation.
- Never try a rejected, unsent or unknown payment again in another form.
- Finish with two or three short plain sentences: what happened, the reason the program gave if it rejected something, and nothing you did not observe in a tool result.`;

export type ClaudeClient = { beta: { messages: Pick<Anthropic["beta"]["messages"], "create"> } };

export interface LoopDeps {
  client: ClaudeClient;
  runTool: (name: string, input: unknown) => Promise<ToolResult>;
  emit: (event: AgentEvent) => void;
  now: () => number;
  cancelled?: () => boolean;
}

function claudeFailure(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The Claude API rejected the server's key.";
  if (err instanceof Anthropic.RateLimitError) return "The Claude API is rate limiting the server. Try again shortly.";
  if (err instanceof Anthropic.APIConnectionError) return "The Claude API did not answer in time.";
  return API_ERRORS.CLAUDE_UNAVAILABLE.message;
}

/** Block types the API says to leave out when they come before the turn's final `fallback` block. */
const DROPPED_BEFORE_FALLBACK = new Set(["thinking", "redacted_thinking", "tool_use", "server_tool_use"]);

/**
 * A response that was handed over to a fallback model keeps the declined model's partial output before
 * the `fallback` block. Its tool calls must not run and are not sent back; the block itself stays.
 */
export function replayableContent(content: Anthropic.Beta.BetaContentBlock[]): Anthropic.Beta.BetaContentBlock[] {
  const boundary = content.map((block) => block.type).lastIndexOf("fallback");
  return content.filter((block, i) => i >= boundary || !DROPPED_BEFORE_FALLBACK.has(block.type));
}

export async function runAgent(prompt: string, { client, runTool, emit, now, cancelled }: LoopDeps): Promise<void> {
  const startedAt = now();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];

  for (let call = 0; call < MAX_MODEL_CALLS && now() - startedAt <= RUN_BUDGET_MS; call++) {
    if (cancelled?.()) return; // nobody is listening: spend no more model calls
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await client.beta.messages.create({
        model: AGENT_MODEL,
        max_tokens: 8000,
        system: SYSTEM_PROMPT,
        tools: TOOLS,
        // One tool at a time: a payment depends on the result of the call before it.
        tool_choice: { type: "auto", disable_parallel_tool_use: true },
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        messages,
      });
    } catch (err) {
      console.error("claude:", sanitize(err));
      emit({ type: "error", code: "CLAUDE_UNAVAILABLE", message: claudeFailure(err) });
      return;
    }

    if (response.stop_reason === "refusal") {
      emit({ type: "error", code: "AGENT_REFUSED", message: API_ERRORS.AGENT_REFUSED.message });
      return;
    }
    const content = replayableContent(response.content);
    for (const block of content) {
      if (block.type === "text" && block.text.trim()) emit({ type: "text", text: block.text });
    }
    // A response cut at max_tokens may hold half a tool call: never run it.
    if (response.stop_reason === "max_tokens") {
      emit({ type: "error", code: "AGENT_TRUNCATED", message: API_ERRORS.AGENT_TRUNCATED.message });
      return;
    }
    if (response.stop_reason !== "tool_use") {
      emit({ type: "done" });
      return;
    }

    // Append-only history: the content (thinking blocks included) goes back unchanged.
    messages.push({ role: "assistant", content });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const block of content) {
      if (block.type !== "tool_use") continue;
      let outcome: ToolResult;
      try {
        outcome = await runTool(block.name, block.input);
      } catch (err) {
        // A payment never throws (see pay.ts); this is a read or the paid API failing.
        console.error("agent tool:", sanitize(err));
        outcome = { content: "The tool failed. Do not send a payment again.", isError: true };
      }
      results.push({ type: "tool_result", tool_use_id: block.id, content: outcome.content, is_error: outcome.isError });
    }
    messages.push({ role: "user", content: results });
  }
  emit({ type: "error", code: "AGENT_STEP_LIMIT", message: API_ERRORS.AGENT_STEP_LIMIT.message });
}
