import { createDeepSeek } from "@ai-sdk/deepseek";
import { agent } from "eve/tools/agent";

const deepseek = createDeepSeek({
  baseURL: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
});

/**
 * Background subagent delegation tool (`taskId` enabled).
 * Delegated runs execute asynchronously and automatically drive Slack's native `plan` / `task_card`.
 */
export default agent({
  models: {
    "deepseek-flash": {
      model: deepseek("deepseek-flash"),
      description: "Fast DeepSeek model for parallel repo inspection, linting, and routine subtasks.",
    },
    "deepseek-v4-pro": {
      model: deepseek("deepseek-v4-pro"),
      description: "Deep reasoning DeepSeek model for complex architecture, root-cause debugging, and PR reviews.",
      reasoning: "high",
    },
  },
});
