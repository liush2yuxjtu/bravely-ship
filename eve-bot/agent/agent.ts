import { createDeepSeek } from "@ai-sdk/deepseek";
import { defineAgent } from "eve";

const deepseek = createDeepSeek({
  baseURL: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
});

const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL ?? "deepseek-v4-pro";

export default defineAgent({
  model: deepseek(DEEPSEEK_MODEL),
  modelContextWindowTokens: 1_000_000,
  reasoning: "high",
});
