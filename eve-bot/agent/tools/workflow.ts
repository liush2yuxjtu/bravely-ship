import { workflow } from "eve/tools/workflow";

/**
 * Durable workflow orchestration tool (`mode: "task"`).
 * Orchestrates multi-step subagent programs in the background without holding a serverless request open,
 * automatically driving Slack's native `plan` / `task_card` and `task_wait` / `task_cancel`.
 */
export default workflow({
  mode: "task",
  maxSubagents: 32,
});
