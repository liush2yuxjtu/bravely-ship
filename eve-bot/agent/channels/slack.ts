import { connectSlackCredentials } from "@vercel/connect/eve";
import { defaultSlackAuth, slackChannel } from "eve/channels/slack";
import { getChannelRuleCard } from "../lib/channel-registry.js";

const SLACK_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_SLACK_UID ?? "slack/bravely-ship-eve-temp";

const FOLLOWED_THREAD_GUIDANCE =
  "You are part of this Slack thread, so you see replies people send each other. " +
  "This message does not @mention you. Apply Claude Tag restraint: answer only if it is addressed to you, " +
  "directly follows up on your work, or asks a factual question you already hold the verified answer to; " +
  "otherwise call `no_reply` silently without writing any text.";

export default slackChannel({
  credentials: connectSlackCredentials(SLACK_CONNECTOR_UID),
  messageContext: { users: true },
  threadContext: { since: "last-agent-reply" },
  approvalChannel: (request) =>
    request.request.kind === "question" ? "ephemeral" : "thread",
  async onMessage(ctx, message) {
    if (message.author?.isBot !== false) return null;

    const auth = defaultSlackAuth(message, ctx);
    const isDirectMessage = message.raw.channel_type === "im";

    if (ctx.isBotMentioned() || ctx.slack.codeChannel || isDirectMessage) {
      return { auth };
    }

    if (
      ctx.edit ||
      (message.threadTs !== message.ts && (await ctx.isSubscribed()))
    ) {
      return {
        auth,
        status: "deferred",
        guidance: FOLLOWED_THREAD_GUIDANCE,
      };
    }

    return null;
  },
  async onSlashCommand(command, ctx) {
    if (command.command !== "/bravely") return;
    const ruleCard = getChannelRuleCard(command.channelId);
    const lines = [
      `*bravely-ship · Channel Guardrail Card (${ruleCard.channel})*`,
      `• Owner: \`${ruleCard.owner}\` | Budget: \`<= ${ruleCard.maxLines} lines\``,
      `• Allowed paths: ${ruleCard.allowPaths.map((p) => `\`${p}\``).join(", ")}`,
      `• Denied paths: ${ruleCard.denyPaths.map((p) => `\`${p}\``).join(", ")}`,
      `• Verify gate: \`${ruleCard.verifyCmd}\``,
      `Tag me in a thread to lint changes, audit \`DESIGN.md\`, or generate an interactive HTML Artifact.`,
    ];
    await ctx.slack.request("chat.postEphemeral", {
      channel: command.channelId,
      user: command.user.id,
      text: lines.join("\n"),
    });
  },
});
