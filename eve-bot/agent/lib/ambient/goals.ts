export interface AmbientGoal {
  channelId: string;
  channelName: string;
  wakeWhen: string;
  engagement: string;
  /** Optional condition for when to @mention the human watcher (Claude Tag alert triage restraint). */
  escalateWhen?: string;
  /** Optional Slack user ID of the channel watcher to @mention only when escalateWhen holds. */
  watcherUserId?: string;
  /** Allow autonomous triage of trusted third-party alert apps (e.g. Sentry, Datadog, PagerDuty). */
  allowAlertBots?: boolean;
  /** Case-insensitive substrings matching trusted alert bot usernames/app names. */
  trustedAlertBots?: string[];
}

export const DEFAULT_TRUSTED_ALERT_BOTS = [
  "sentry",
  "datadog",
  "pagerduty",
  "alertmanager",
  "opsgenie",
  "grafana",
  "vercel",
  "github",
];

export const WATCHED_CHANNELS: Record<string, AmbientGoal> = {
  C0CTYC1DVCL: {
    channelId: "C0CTYC1DVCL",
    channelName: "#all-bravely-ship-lab",
    wakeWhen:
      "Someone asks an unanswered question about channel AGENTS.md rules, DESIGN.md guardrails, denied paths, shipping to main, " +
      "or a trusted monitoring app (Sentry/Datadog) posts a production error or latency alert, or someone asks for an HTML handoff artifact or PR review. " +
      "NOT social chat, lunch plans, announcements, third-person remarks about the bot, or requests naming another person or bot.",
    engagement:
      "Answer directly from the channel guardrail card or tools in 1-3 plain sentences with zero AI tells. " +
      "For trusted alert bots, reproduce or correlate the offending commit and blast radius calmly; only @mention a human when their call is required. " +
      "If uncertain or already answered by a human, call `no_reply`.",
    escalateWhen:
      "Production blast radius exceeds canary hosts, rollback approval is needed, or a denied path blocks an automatic fix.",
    allowAlertBots: true,
    trustedAlertBots: DEFAULT_TRUSTED_ALERT_BOTS,
  },
};

export function getChannelWatch(channelId: string): AmbientGoal | undefined {
  return WATCHED_CHANNELS[channelId];
}

export function setChannelWatch(goal: AmbientGoal): AmbientGoal {
  const normalized: AmbientGoal = {
    ...goal,
    allowAlertBots: goal.allowAlertBots ?? true,
    trustedAlertBots:
      goal.trustedAlertBots && goal.trustedAlertBots.length > 0
        ? goal.trustedAlertBots
        : DEFAULT_TRUSTED_ALERT_BOTS,
  };
  WATCHED_CHANNELS[goal.channelId] = normalized;
  return normalized;
}

export function removeChannelWatch(channelId: string): boolean {
  if (!(channelId in WATCHED_CHANNELS)) return false;
  delete WATCHED_CHANNELS[channelId];
  return true;
}

export function listChannelWatches(): AmbientGoal[] {
  return Object.values(WATCHED_CHANNELS);
}

/**
 * Determine whether an inbound bot/app message is a trusted third-party alert source
 * (such as Sentry [APP] or Datadog [APP]) in a watched channel, while strictly blocking self-loops.
 */
export function isTrustedAlertBotMessage(input: {
  channelId: string;
  authorName?: string | null;
  botId?: string | null;
  selfBotId?: string | null;
  text?: string | null;
}): boolean {
  const goal = WATCHED_CHANNELS[input.channelId];
  if (!goal?.allowAlertBots) return false;
  if (input.selfBotId && input.botId && input.botId === input.selfBotId) {
    return false;
  }

  const ownNames = ["bravely-ship", "bravely-ship-eve", "bravely-ship-eve-temp"];
  const authorLower = (input.authorName ?? "").toLowerCase();
  if (ownNames.some((n) => authorLower.includes(n))) {
    return false;
  }

  const allowIds = (process.env.SLACK_TRUSTED_ALERT_BOT_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (input.botId && allowIds.includes(input.botId)) {
    return true;
  }

  const patterns = (goal.trustedAlertBots ?? DEFAULT_TRUSTED_ALERT_BOTS).map((s) =>
    s.toLowerCase(),
  );
  const textLower = (input.text ?? "").toLowerCase();
  return patterns.some(
    (pat) => authorLower.includes(pat) || textLower.includes(`view in ${pat}`),
  );
}

export function formatGoalContext(goal: AmbientGoal): string {
  const lines = [
    `Ambient channel goal (${goal.channelName}):`,
    `Wake when: ${goal.wakeWhen}`,
    `How to engage: ${goal.engagement}`,
  ];
  if (goal.escalateWhen) {
    lines.push(
      `Escalation rule: Only tag ${goal.watcherUserId ? `<@${goal.watcherUserId}>` : "the channel owner"} when: ${goal.escalateWhen}`,
    );
  }
  return lines.join("\n");
}

// Runtime thread/channel mute registry (controlled by `!mute` / `!unmute` / `👎` reaction)
const mutedThreads = new Set<string>();
const mutedChannels = new Set<string>();
// High-volume channel auto-pause (mirrors Claude Tag burst protection)
const channelBurstTimestamps = new Map<string, number[]>();
const BURST_WINDOW_MS = 60_000;
const BURST_PAUSE_THRESHOLD = 12;

export function recordUnpromptedChannelTraffic(
  channelId: string,
  nowMs = Date.now(),
): boolean {
  const prev = channelBurstTimestamps.get(channelId) ?? [];
  const recent = prev.filter((ts) => nowMs - ts <= BURST_WINDOW_MS);
  recent.push(nowMs);
  channelBurstTimestamps.set(channelId, recent);
  return recent.length >= BURST_PAUSE_THRESHOLD;
}

export function resetChannelBurst(channelId: string) {
  channelBurstTimestamps.delete(channelId);
}

export function muteThread(channelId: string, threadTs: string) {
  mutedThreads.add(`${channelId}:${threadTs}`);
}

export function unmuteThread(channelId: string, threadTs: string) {
  mutedThreads.delete(`${channelId}:${threadTs}`);
}

export function isThreadMuted(channelId: string, threadTs: string): boolean {
  return mutedChannels.has(channelId) || mutedThreads.has(`${channelId}:${threadTs}`);
}

export function muteChannel(channelId: string) {
  mutedChannels.add(channelId);
}

export function unmuteChannel(channelId: string) {
  mutedChannels.delete(channelId);
}

export function isChannelMuted(channelId: string): boolean {
  return mutedChannels.has(channelId);
}
