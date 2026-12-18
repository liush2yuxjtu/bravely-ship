import { defineDynamic, defineInstructions } from "eve/instructions";
import {
  formatRuleCardPrompt,
  getChannelRuleCard,
} from "../lib/channel-registry.js";

/**
 * Dynamic per-Slack-channel AGENTS.md guardrail injector.
 * Replaces a noisy centralized "Team Brain" with explicit rules scoped to the active Slack channel.
 */
export default defineDynamic((ctx) => {
  const meta = (ctx.channel?.metadata ?? {}) as Record<string, unknown>;
  const spaceId =
    typeof meta.channelId === "string"
      ? meta.channelId
      : typeof ctx.conversation?.space?.id === "string"
        ? ctx.conversation.space.id
        : null;

  const card = getChannelRuleCard(spaceId);
  return defineInstructions({
    role: "system",
    content: formatRuleCardPrompt(card),
  });
});
