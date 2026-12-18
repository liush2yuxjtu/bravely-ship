import { connectSlackCredentials } from "@vercel/connect/eve";
import { slackChannel } from "eve/channels/slack";
import { getChannelRuleCard } from "../lib/channel-registry.js";

const SLACK_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_SLACK_UID ?? "slack/bravely-ship-eve-temp";

export default slackChannel({
  // Zero-secret Slack auth via Vercel Connect:
  // Run `vercel connect create slack --name bravely-ship --triggers --trigger-path /eve/v1/slack`
  // or `eve add channel/slack` to provision & bind this connector.
  credentials: connectSlackCredentials(SLACK_CONNECTOR_UID),
  threadContext: { since: "last-agent-reply" },
  approvalChannel: (request) =>
    request.request.kind === "question" ? "ephemeral" : "thread",
  async onSlashCommand(command, ctx) {
    if (command.command !== "/bravely") return;
    const ruleCard = getChannelRuleCard(command.channelId);
    const lines = [
      `*bravely-ship · Channel Guardrail Card (${ruleCard.channel})*`,
      `• Owner: \`${ruleCard.owner}\` | Budget: \`<= ${ruleCard.maxLines} lines\``,
      `• Allowed paths: ${ruleCard.allowPaths.map((p) => `\`${p}\``).join(", ")}`,
      `• Denied paths: ${ruleCard.denyPaths.map((p) => `\`${p}\``).join(", ")}`,
      `• Verify gate: \`${ruleCard.verifyCmd}\``,
      `Mention me in a thread to lint changes, audit \`DESIGN.md\`, or generate an interactive HTML Artifact.`,
    ];
    await ctx.slack.request("chat.postEphemeral", {
      channel: command.channelId,
      user: command.user.id,
      text: lines.join("\n"),
    });
  },
});
