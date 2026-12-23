import { byPrincipal, defineDynamicSchedules } from "eve/schedules";
import { z } from "zod";
import slack from "../channels/slack.js";

/**
 * Dynamic Slack Routines (mirrors Claude Tag's channel & personal routines).
 * Exposes `schedule__routines__create`, `list`, `get`, `update`, `enable`, `disable`, `delete`, `invoke`.
 */
export default defineDynamicSchedules({
  id: "routines",
  description:
    "Create, list, pause, resume, or delete scheduled Slack routines (recurring cron, one-time, or delayed tasks) " +
    "for either the shared Slack channel or the requester's personal DM.",
  inputSchema: z
    .object({
      task: z.string().min(1).max(2000),
      channelId: z
        .string()
        .optional()
        .describe("Target Slack channel ID (defaults to the invoking Slack channel)."),
      threadTs: z.string().optional().describe("Optional Slack thread timestamp to post updates into."),
    })
    .strict(),
  scopes: {
    channel: {
      description: "Shared routine owned by the active Slack channel.",
      resolve(context) {
        const meta = (context.channel?.metadata ?? {}) as Record<string, unknown>;
        const cid =
          typeof meta.channelId === "string"
            ? meta.channelId
            : "C0CTYC1DVCL";
        return ["channel", cid];
      },
    },
    personal: {
      description: "Personal routine owned by the signed-in caller.",
      resolve: byPrincipal,
    },
  },
  async auth({ principal }) {
    if (!principal?.principalId) return null;
    return {
      attributes: {
        routineOwner: principal.principalId,
      },
    };
  },
  async run({ payload, occurrence, to }) {
    const channelId = payload.channelId ?? "C0CTYC1DVCL";
    const target = payload.threadTs
      ? { channelId, threadTs: payload.threadTs }
      : { channelId };
    await to(slack, target).send(
      `Routine "${occurrence.displayName}" fired at ${occurrence.scheduledAt}.\nTask: ${payload.task}\n` +
        `Follow Claude Tag routine rules: check current facts first; if conditional and nothing is due, call no_reply.`,
    );
  },
});
