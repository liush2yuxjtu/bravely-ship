import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  DEFAULT_TRUSTED_ALERT_BOTS,
  listChannelWatches,
  removeChannelWatch,
  setChannelWatch,
} from "../lib/ambient/goals.js";

/**
 * Conversational dynamic channel watching & standing alert-triage instructions.
 * Mirrors Claude Tag's inline "Watch this channel, triage what comes in, tag me only when X" flow.
 */
export default defineTool({
  description:
    "Enable, update, list, or disable ambient channel watching and autonomous alert triage rules " +
    "(including trusted Sentry/Datadog app alerts and conditional human escalation rules).",
  inputSchema: z.object({
    action: z.enum(["enable", "disable", "list"]),
    channelId: z.string().optional().describe("Slack channel ID; defaults to the active channel."),
    channelName: z.string().optional().describe("Human-readable channel name, e.g. #prod-alerts."),
    wakeWhen: z
      .string()
      .optional()
      .describe("When the bot should wake up and respond without being @mentioned."),
    engagement: z
      .string()
      .optional()
      .describe("How the bot should triage or engage when triggered."),
    escalateWhen: z
      .string()
      .optional()
      .describe("Only @mention the human watcher when this condition is met."),
    allowAlertBots: z
      .boolean()
      .default(true)
      .describe("Allow autonomous triage of trusted monitoring apps like Sentry and Datadog."),
    trustedAlertBots: z
      .array(z.string())
      .optional()
      .describe("Optional list of trusted alert app names."),
  }),
  async execute(input, ctx) {
    if (input.action === "list") {
      return {
        status: "PASS",
        watchedChannels: listChannelWatches(),
      };
    }

    const meta = (ctx.channel?.metadata ?? {}) as Record<string, unknown>;
    const channelId =
      input.channelId ??
      (typeof meta.channelId === "string"
        ? meta.channelId
        : typeof ctx.conversation?.space?.id === "string"
          ? ctx.conversation.space.id
          : "");

    if (!channelId) {
      throw new Error("Could not resolve target channelId for watch_channel.");
    }

    if (input.action === "disable") {
      const removed = removeChannelWatch(channelId);
      return { status: "PASS", channelId, watching: false, removed };
    }

    const watcherUserId =
      typeof meta.triggeringUserId === "string" ? meta.triggeringUserId : undefined;

    const goal = setChannelWatch({
      channelId,
      channelName: input.channelName ?? `#${channelId}`,
      wakeWhen:
        input.wakeWhen ??
        "Incoming Sentry/Datadog production alerts, backlog triage requests, or unanswered engineering guardrail questions.",
      engagement:
        input.engagement ??
        "Triage root cause, check recent deploys and blast radius, keep replies concise and calm, and call no_reply for unrelated chatter.",
      escalateWhen:
        input.escalateWhen ??
        "Only tag the watcher when human approval, rollback sign-off, or cross-team intervention is required.",
      watcherUserId,
      allowAlertBots: input.allowAlertBots,
      trustedAlertBots: input.trustedAlertBots ?? DEFAULT_TRUSTED_ALERT_BOTS,
    });

    return {
      status: "PASS",
      watching: true,
      goal,
      note: "Active immediately in this runtime; also save a one-line standing watch rule to channel memory so it persists across cold starts.",
    };
  },
});
