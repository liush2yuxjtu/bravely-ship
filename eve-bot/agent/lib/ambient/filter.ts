import { createDeepSeek } from "@ai-sdk/deepseek";
import { generateText } from "ai";
import type { AmbientGoal } from "./goals.js";

const FILTER_TIMEOUT_MS = 4_000;

/**
 * Lightweight DeepSeek Flash pre-filter for top-level unmentioned Slack messages
 * in watched channels (mirrors Eve's ambient-listening pattern using DEEPSEEK_API_KEY).
 * Returns true when the message should be SKIPPED (clearly irrelevant); fails open (false)
 * so borderline messages fall through to the full Claude Tag `no_reply` gate.
 */
export async function skipChannelMessage(
  messageText: string,
  goal: AmbientGoal,
): Promise<boolean> {
  const text = messageText.trim();
  if (!text) return true;

  // Zero-cost deterministic fast-skip for obvious non-addressed noise:
  // mentions of another user (<@U...>) at the very start of the message
  if (/^<@U[A-Z0-9]+>/.test(text)) {
    return true;
  }

  if (!process.env.DEEPSEEK_API_KEY) {
    return false;
  }

  try {
    const deepseek = createDeepSeek({
      baseURL: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
    });
    const result = await generateText({
      model: deepseek(process.env.DEEPSEEK_MODEL ?? "deepseek-flash"),
      system:
        "You are a fast Slack ambient-listening triage filter. Decide whether an unmentioned channel message " +
        "matches the channel's wake goal. Reply with ONLY one word: RESPOND or SKIP. " +
        "Reply SKIP for social chat, lunch/scheduling banter, third-person remarks about the bot, or messages aimed at another colleague. " +
        "When unsure, reply RESPOND so the full agent can decide whether to call no_reply.",
      prompt: `Wake goal: ${goal.wakeWhen}\n\nSlack message:\n${text.slice(0, 600)}`,
      maxOutputTokens: 16,
      abortSignal: AbortSignal.timeout(FILTER_TIMEOUT_MS),
    });

    const verdict = result.text.trim().toUpperCase();
    return verdict.startsWith("SKIP");
  } catch {
    // Fail open to full Claude Tag `no_reply` gate on timeout/error
    return false;
  }
}
