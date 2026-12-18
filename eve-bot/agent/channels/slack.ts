import { connectSlackCredentials } from "@vercel/connect/eve";
import { defaultSlackAuth, slackChannel } from "eve/channels/slack";
import {
  formatGoalContext,
  isChannelMuted,
  isThreadMuted,
  muteChannel,
  muteThread,
  unmuteChannel,
  unmuteThread,
  WATCHED_CHANNELS,
} from "../lib/ambient/goals.js";
import { skipChannelMessage } from "../lib/ambient/filter.js";
import { getChannelRuleCard } from "../lib/channel-registry.js";
import { getGitHubConfig } from "../lib/github-client.js";

const SLACK_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_SLACK_UID ?? "slack/bravely-ship-eve-temp";

const FOLLOWED_THREAD_GUIDANCE =
  "You are part of this Slack thread, so you see replies people send each other. " +
  "This message does not @mention you. Apply Claude Tag restraint: answer only if it is addressed to you, " +
  "directly follows up on your work, or asks a factual question you already hold the verified answer to; " +
  "otherwise call `no_reply` silently without writing any text.";

const AMBIENT_CHANNEL_GUIDANCE =
  "This top-level channel message does not @mention you, but the ambient filter thought your channel goal may apply. " +
  "Answer only if you hold a concrete verified answer or actionable artifact offer; otherwise call `no_reply` silently without writing any text.";

function extractBangCommand(rawText: string): { cmd: string; arg: string } | null {
  const cleaned = rawText
    .replace(/<@[A-Z0-9]+>/g, "")
    .trim();
  const match = cleaned.match(/^!([a-z]+)(?:\s+(.*))?$/i);
  if (!match) return null;
  return { cmd: match[1].toLowerCase(), arg: (match[2] ?? "").trim() };
}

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
    const isMention = ctx.isBotMentioned();
    const replyThreadTs = message.threadTs || message.ts;

    // 1. Claude Tag bang commands after @mention (`!help`, `!status`, `!rules`, `!mute`, `!unmute`, `!budget`, `!model`)
    if (isMention || isDirectMessage) {
      const bang = extractBangCommand(message.text ?? "");
      if (bang) {
        const card = getChannelRuleCard(message.channelId);
        const gh = getGitHubConfig();
        const modelId = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
        let replyText = "";

        if (bang.cmd === "help") {
          replyText = [
            "Available commands (tag me + command, or use `/bravely`):",
            "`!status` — active model, memory, GitHub repos, ambient mode",
            "`!rules` — active channel `<=100`-line guardrail card",
            "`!mute` / `!unmute` — pause or resume unprompted replies (`!mute channel` for channel scope)",
            "`!budget` — current session token & timeout limits",
            "`!model` — active DeepSeek model and override env var",
          ].join("\n");
        } else if (bang.cmd === "status") {
          const watched = Boolean(WATCHED_CHANNELS[message.channelId]);
          const muted = isThreadMuted(message.channelId, replyThreadTs);
          replyText = [
            `Model: \`deepseek/${modelId}\` (official API) | Channel card: \`${card.channel}\``,
            `Memory: Vercel Blob channel slot (\`channel\`) | Routines: dynamic schedules enabled`,
            `Ambient watch: ${watched ? (muted ? "muted" : "active") : "off"} | Repo: \`${gh.targetRepo}\` | Artifacts Pages (\`${gh.artifactsBranch}\`): \`https://${gh.artifactsRepo.split("/")[0]}.github.io/${gh.artifactsRepo.split("/")[1]}/\``,
          ].join("\n");
        } else if (bang.cmd === "rules") {
          replyText = [
            `${card.channel} guardrail card (owner \`${card.owner}\`, budget \`<= ${card.maxLines} lines\`)`,
            `Allowed: ${card.allowPaths.map((p) => `\`${p}\``).join(", ")}`,
            `Denied: ${card.denyPaths.map((p) => `\`${p}\``).join(", ")}`,
            `Verify: \`${card.verifyCmd}\``,
          ].join("\n");
        } else if (bang.cmd === "mute") {
          if (bang.arg.toLowerCase() === "channel") {
            muteChannel(message.channelId);
            replyText = "Muted unprompted replies for this channel. Tag me whenever you want me back, or run `!unmute channel`.";
          } else {
            muteThread(message.channelId, replyThreadTs);
            replyText = "Muted unprompted replies in this thread. Tag me directly or run `!unmute` to resume.";
          }
        } else if (bang.cmd === "unmute") {
          if (bang.arg.toLowerCase() === "channel" || isChannelMuted(message.channelId)) {
            unmuteChannel(message.channelId);
          }
          unmuteThread(message.channelId, replyThreadTs);
          replyText = "Resumed unprompted thread/channel participation.";
        } else if (bang.cmd === "budget") {
          const maxIn = Number(process.env.MAX_WINDOW_INPUT_TOKENS ?? 200_000).toLocaleString();
          const maxOut = Number(process.env.MAX_WINDOW_OUTPUT_TOKENS ?? 25_000).toLocaleString();
          replyText = `Session window cap: \`${maxIn}\` uncached input tokens or \`${maxOut}\` output tokens; idle timeout 7 days.`;
        } else if (bang.cmd === "model") {
          replyText = `Active model: \`deepseek/${modelId}\` via \`https://api.deepseek.com\`. Switch via Vercel env \`DEEPSEEK_MODEL\` (\`deepseek-flash\` or \`deepseek-v4-pro\`).`;
        }

        if (replyText) {
          await ctx.slack.request("chat.postMessage", {
            channel: message.channelId,
            thread_ts: replyThreadTs,
            text: replyText,
          });
          return null;
        }
      }

      // Multiplayer steering on addressed messages (mentions, DMs, code channels)
      return {
        auth,
        turnPolicy: { mode: "steer", principal: "retain" },
      };
    }

    if (ctx.slack.codeChannel) {
      return { auth };
    }

    // Respect thread/channel mute state for all unmentioned traffic
    if (isThreadMuted(message.channelId, replyThreadTs)) {
      return null;
    }

    // 2. Followed-thread steering without re-@mentioning (Claude Tag thread continuity)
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

    // 3. Top-level ambient listening in watched channels (Eve ambient-listening + Claude Tag restraint)
    const goal = WATCHED_CHANNELS[message.channelId];
    if (goal && message.threadTs === message.ts) {
      if (await skipChannelMessage(message.text ?? "", goal)) {
        return null;
      }
      return {
        auth,
        status: "deferred",
        guidance: AMBIENT_CHANNEL_GUIDANCE,
        context: [formatGoalContext(goal)],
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
      `Tag me with \`!help\` for commands, or tag me in a thread to lint, audit, open a Draft PR, schedule a routine, or publish an HTML Artifact.`,
    ];
    await ctx.slack.request("chat.postEphemeral", {
      channel: command.channelId,
      user: command.user.id,
      text: lines.join("\n"),
    });
  },
});
