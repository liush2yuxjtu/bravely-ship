import { createDeepSeek } from "@ai-sdk/deepseek";
import { defineAgent } from "eve";

const deepseek = createDeepSeek({
  baseURL: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
});

const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";

export const SPEND_CAP = {
  maxUncachedInputTokens: Number(process.env.MAX_WINDOW_INPUT_TOKENS ?? 200_000),
  maxOutputTokens: Number(process.env.MAX_WINDOW_OUTPUT_TOKENS ?? 25_000),
  sessionTimeoutMs: 7 * 24 * 60 * 60 * 1_000,
};

export default defineAgent({
  model: deepseek(DEEPSEEK_MODEL),
  modelContextWindowTokens: 1_000_000,
  reasoning: "high",
  limits: {
    sessionUsage: ({ window }) =>
      window.inputTokens - window.cacheReadTokens >= SPEND_CAP.maxUncachedInputTokens ||
      window.outputTokens >= SPEND_CAP.maxOutputTokens,
    sessionTimeoutMs: SPEND_CAP.sessionTimeoutMs,
  },
});
