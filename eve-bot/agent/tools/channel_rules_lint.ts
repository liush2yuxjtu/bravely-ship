import { defineTool } from "eve/tools";
import { z } from "zod";
import { getChannelRuleCard } from "../lib/channel-registry.js";

function matchesGlob(filePath: string, pattern: string): boolean {
  const norm = filePath.replace(/^\.\//, "");
  const pat = pattern.replace(/^\.\//, "");
  if (pat.endsWith("/**")) {
    const prefix = pat.slice(0, -3).replace(/\/$/, "");
    return norm === prefix || norm.startsWith(`${prefix}/`);
  }
  const escaped = pat
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`).test(norm);
}

export default defineTool({
  description:
    "Lint changed file paths and optional AGENTS.md line count against the active Slack channel's <=100-line guardrail card.",
  inputSchema: z.object({
    changedFiles: z
      .array(z.string().min(1))
      .describe("Repository-relative file paths touched by the change."),
    channelId: z
      .string()
      .optional()
      .describe("Optional Slack channel ID override; defaults to current channel."),
    agentsLineCount: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe("Optional current line count of AGENTS.md to enforce <=100-line budget."),
  }),
  async execute({ changedFiles, channelId, agentsLineCount }, ctx) {
    const meta = (ctx.channel?.metadata ?? {}) as Record<string, unknown>;
    const resolvedChannelId =
      channelId ??
      (typeof meta.channelId === "string" ? meta.channelId : null) ??
      ctx.conversation?.space?.id ??
      null;

    const card = getChannelRuleCard(resolvedChannelId);
    const allowedHits: string[] = [];
    const outOfScopeHits: string[] = [];
    const deniedHits: string[] = [];

    for (const file of changedFiles) {
      if (card.denyPaths.some((p) => matchesGlob(file, p))) {
        deniedHits.push(file);
      } else if (!card.allowPaths.some((p) => matchesGlob(file, p))) {
        outOfScopeHits.push(file);
      } else {
        allowedHits.push(file);
      }
    }

    const budgetOk =
      agentsLineCount === undefined ? true : agentsLineCount <= card.maxLines;

    const status =
      !budgetOk || deniedHits.length > 0
        ? "FAIL"
        : outOfScopeHits.length > 0
          ? "ESCALATE_TO_ARTIFACT"
          : "PASS";

    return {
      status,
      channel: card.channel,
      channelId: card.channelId,
      budgetOk,
      maxLines: card.maxLines,
      allowedHits,
      outOfScopeHits,
      deniedHits,
      nextAction:
        status === "PASS"
          ? `Run ${card.verifyCmd} and proceed to bravely push to main.`
          : status === "ESCALATE_TO_ARTIFACT"
            ? "Call generate_handoff_artifact so humans can review out-of-scope files visually."
            : "Fix AGENTS.md line budget or revert denied-path edits before shipping.",
    };
  },
});
