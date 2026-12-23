import { connectSlackCredentials } from "@vercel/connect/eve";
import { defaultSlackAuth, slackChannel } from "eve/channels/slack";
import {
  formatGoalContext,
  getChannelWatch,
  isChannelMuted,
  isThreadMuted,
  isTrustedAlertBotMessage,
  muteChannel,
  muteThread,
  recordUnpromptedChannelTraffic,
  resetChannelBurst,
  unmuteChannel,
  unmuteThread,
} from "../lib/ambient/goals.js";
import { skipChannelMessage } from "../lib/ambient/filter.js";
import { getChannelRuleCard } from "../lib/channel-registry.js";
import { getGitHubConfig } from "../lib/github-client.js";
import {
  BRAVELY_OPEN_MODAL_ACTION_ID,
  BRAVELY_TASK_MODAL_CALLBACK_ID,
  buildTaskLauncherModal,
  parseTaskModalSubmission,
} from "../lib/slack-modals.js";
import { createBravelySlackTaskCardRenderer } from "../lib/slack-task-card.js";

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

const EDITED_MESSAGE_GUIDANCE =
  "A participant edited an earlier message in this Slack conversation. " +
  "Inspect the diff carefully: only respond if the edit changes the task, fixes a factual constraint, or requires revising your work; " +
  "for cosmetic typo fixes, call `no_reply` silently.";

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
  codeChannels: true,
  messageContext: { users: true },
  threadContext: { since: "last-agent-reply" },
  approvalChannel: (request) =>
    request.request.kind === "question" ? "ephemeral" : "thread",
  renderers: [createBravelySlackTaskCardRenderer()],
  async onMessage(ctx, message) {
    const replyThreadTs = message.threadTs || message.ts;

    // Allow trusted third-party alert apps (e.g. Sentry, Datadog) in watched channels while blocking self-loops
    if (message.author?.isBot !== false) {
      const rawBotId =
        typeof (message.raw as Record<string, unknown>).bot_id === "string"
          ? ((message.raw as Record<string, unknown>).bot_id as string)
          : null;
      const authorName =
        message.author?.displayName ?? message.author?.fullName ?? null;
      const goal = getChannelWatch(message.channelId);
      if (
        goal &&
        !isThreadMuted(message.channelId, replyThreadTs) &&
        isTrustedAlertBotMessage({
          channelId: message.channelId,
          authorName,
          botId: rawBotId,
          text: message.text,
        })
      ) {
        return {
          auth: null,
          status: "deferred",
          guidance:
            "A trusted monitoring/alert app posted in a watched channel. " +
            "Triage root cause, correlate recent deploys and blast radius calmly, and follow the channel's escalation rule; " +
            "if it is noise or already resolved, call `no_reply` silently.",
          context: [formatGoalContext(goal)],
        };
      }
      return null;
    }

    const auth = defaultSlackAuth(message, ctx);
    const isDirectMessage = message.raw.channel_type === "im";
    const isMention = ctx.isBotMentioned();

    // 1. Claude Tag bang commands after @mention (`!help`, `!status`, `!rules`, `!mute`, `!unmute`, `!budget`, `!model`, `!code`)
    if (isMention || isDirectMessage || ctx.slack.codeChannel) {
      const bang = extractBangCommand(message.text ?? "");
      if (bang) {
        const card = getChannelRuleCard(message.channelId);
        const gh = getGitHubConfig();
        const modelId = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
        let replyText = "";

        if (bang.cmd === "stop") {
          await ctx.cancel();
          replyText = "Stopped the active run in this thread.";
        } else if (bang.cmd === "code") {
          if (ctx.slack.codeChannel) {
            replyText = "You are already inside a dedicated Slack Code Channel session.";
          } else {
            const parts = bang.arg.split(/\s+/).filter(Boolean);
            const maybeName = parts[0] && /^[a-z0-9_-]{2,40}$/i.test(parts[0]) ? parts[0] : undefined;
            const taskPrompt = maybeName ? parts.slice(1).join(" ").trim() : bang.arg.trim();
            const opened = await ctx.openCodeChannel(maybeName ? { name: maybeName } : undefined);
            await opened.send(
              taskPrompt ||
                `Dedicated Code Channel opened from <#${message.channelId}>. Use update_todo to plan steps and execute with care.`,
              {
                auth,
                turnPolicy: { mode: "steer", principal: "retain" },
              },
            );
            return null;
          }
        } else if (bang.cmd === "help") {
          replyText = [
            "Commands (mention me + command, or use `/bravely`):",
            "`!code [name] [task]` — open a dedicated coding channel for focused work",
            "`!status` — view active channel settings, watch state, and connected tools",
            "`!rules` — view this channel's protected-path and review rules",
            "`!mute` / `!unmute` — pause or resume automatic replies (`!mute channel` for the whole channel; a `👎` reaction also mutes a thread)",
            "`!stop` — stop the active run in this thread",
            "`!budget` — view current session limits",
            "`/bravely task` — open the quick task launcher",
          ].join("\n");
        } else if (bang.cmd === "status") {
          const watched = Boolean(getChannelWatch(message.channelId));
          const muted = isThreadMuted(message.channelId, replyThreadTs);
          replyText = [
            `Channel rules: \`${card.channel}\` | Alert watch: ${watched ? (muted ? "paused" : "active") : "off"}`,
            `Connected personal apps: GitHub · Gmail · Calendar · Datadog · Sentry · Linear · Notion · Salesforce`,
            `Repository: \`${gh.targetRepo}\` | Rollout pages: \`https://${gh.artifactsRepo.split("/")[0]}.github.io/${gh.artifactsRepo.split("/")[1]}/\``,
          ].join("\n");
        } else if (bang.cmd === "rules") {
          replyText = [
            `${card.channel} release rules (owner \`${card.owner}\`)`,
            `Safe paths: ${card.allowPaths.map((p) => `\`${p}\``).join(", ")}`,
            `Protected paths: ${card.denyPaths.map((p) => `\`${p}\``).join(", ")}`,
            `Check: \`${card.verifyCmd}\``,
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
            ...(ctx.slack.codeChannel ? {} : { thread_ts: replyThreadTs }),
            text: replyText,
          });
          return null;
        }
      }

      // Explicit @mention or DM resets high-volume ambient auto-pause
      resetChannelBurst(message.channelId);

      // Principal-safe multiplayer steering: same caller steers live; another caller queues its own turn
      return {
        auth,
        turnPolicy: { mode: "steer", principal: "match" },
      };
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

    // 3. Top-level ambient listening in watched channels (Eve ambient-listening + Claude Tag restraint + burst auto-pause)
    const goal = getChannelWatch(message.channelId);
    if (goal && message.threadTs === message.ts) {
      if (recordUnpromptedChannelTraffic(message.channelId)) {
        return null;
      }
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
  async onMessageEdited(ctx, edit) {
    if (edit.message.author?.isBot !== false) return null;
    const replyThreadTs = edit.message.threadTs || edit.message.ts;
    if (!ctx.slack.codeChannel && isThreadMuted(edit.message.channelId, replyThreadTs)) {
      return null;
    }
    const auth = defaultSlackAuth(edit.message, ctx);
    return {
      auth,
      guidance: EDITED_MESSAGE_GUIDANCE,
      turnPolicy: { mode: "steer", principal: "retain" },
    };
  },
  async onStop(ctx, event) {
    if (!event.userId) return null;
    return { auth: ctx.defaultAuth };
  },
  async onEvent(_ctx, event) {
    const raw = event as unknown as Record<string, unknown>;
    if (raw.type === "reaction_added") {
      const reaction = String(raw.reaction ?? "").toLowerCase();
      if (reaction === "-1" || reaction === "thumbsdown") {
        const item = (raw.item ?? {}) as Record<string, unknown>;
        const channelId = typeof item.channel === "string" ? item.channel : "";
        const ts = typeof item.ts === "string" ? item.ts : "";
        if (channelId && ts) {
          muteThread(channelId, ts);
        }
      }
    }
  },
  async onSlashCommand(command, ctx) {
    if (command.command !== "/bravely") return;
    const sub = command.text.trim().toLowerCase();
    if ((sub === "task" || sub === "modal" || sub === "new") && command.triggerId) {
      await ctx.slack.request("views.open", {
        trigger_id: command.triggerId,
        view: buildTaskLauncherModal({ channelId: command.channelId }),
      });
      return;
    }

    const ruleCard = getChannelRuleCard(command.channelId);
    const lines = [
      `*bravely-ship · Release Rules (${ruleCard.channel})*`,
      `• Owner: \`${ruleCard.owner}\``,
      `• Safe paths: ${ruleCard.allowPaths.map((p) => `\`${p}\``).join(", ")}`,
      `• Protected paths: ${ruleCard.denyPaths.map((p) => `\`${p}\``).join(", ")}`,
      `• Verification: \`${ruleCard.verifyCmd}\``,
      `Use \`/bravely task\`, \`!code [name]\`, or \`!help\` to start a task or open a focused channel.`,
    ];
    await ctx.slack.request("chat.postEphemeral", {
      channel: command.channelId,
      user: command.user.id,
      text: lines.join("\n"),
      blocks: [
        {
          type: "section",
          text: { type: "mrkdwn", text: lines.join("\n") },
        },
        {
          type: "actions",
          elements: [
            {
              type: "button",
              action_id: BRAVELY_OPEN_MODAL_ACTION_ID,
              text: { type: "plain_text", text: "Start a task" },
              style: "primary",
              value: command.channelId,
            },
          ],
        },
      ],
    });
  },
  async onShortcut(shortcut, ctx) {
    const channelId = shortcut.type === "message_action" ? shortcut.channelId : "";
    const threadTs =
      shortcut.type === "message_action"
        ? shortcut.message.threadTs || shortcut.message.ts
        : undefined;
    const initialText = shortcut.type === "message_action" ? shortcut.message.text : undefined;
    await ctx.slack.request("views.open", {
      trigger_id: shortcut.triggerId,
      view: buildTaskLauncherModal({
        channelId,
        threadTs,
        initialText,
      }),
    });
  },
  async onInteraction(action, ctx) {
    if (action.actionId === BRAVELY_OPEN_MODAL_ACTION_ID && action.triggerId) {
      await ctx.slack.request("views.open", {
        trigger_id: action.triggerId,
        view: buildTaskLauncherModal({
          channelId: action.value || ctx.slack.channelId,
          threadTs: ctx.slack.threadTs || undefined,
        }),
      });
    }
  },
  async onView(event, ctx) {
    if (event.type !== "submit" || event.callbackId !== BRAVELY_TASK_MODAL_CALLBACK_ID) {
      return;
    }
    const parsed = parseTaskModalSubmission(event);
    if (!parsed.ok) {
      return { action: "errors", errors: parsed.errors };
    }

    const { channelId, threadTs, goal, mode, codeChannelName } = parsed.data;
    const modeLabel =
      mode === "code_channel"
        ? `Coding Channel${codeChannelName ? ` (${codeChannelName})` : ""}`
        : mode === "handoff_artifact"
          ? "Rollout Decision Page"
          : "Live Progress Plan";

    ctx.waitUntil(
      ctx.slack.request("chat.postMessage", {
        channel: channelId,
        ...(threadTs ? { thread_ts: threadTs } : {}),
        text: [
          `<@${event.user.id}> started a *${modeLabel}*:`,
          `> ${goal.replace(/\n/g, "\n> ")}`,
          mode === "code_channel"
            ? `Reply with \`@bravely-ship !code ${codeChannelName ?? "task"} ${goal.slice(0, 120)}\` to open the focused channel.`
            : `Mention \`@bravely-ship\` in this thread to begin with live progress updates.`,
        ].join("\n"),
      }),
    );

    return { action: "close" };
  },
});
