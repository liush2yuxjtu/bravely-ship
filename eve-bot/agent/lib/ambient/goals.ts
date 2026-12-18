export interface AmbientGoal {
  channelId: string;
  channelName: string;
  wakeWhen: string;
  engagement: string;
}

export const WATCHED_CHANNELS: Record<string, AmbientGoal> = {
  C0CTYC1DVCL: {
    channelId: "C0CTYC1DVCL",
    channelName: "#all-bravely-ship-lab",
    wakeWhen:
      "Someone asks an unanswered question about channel AGENTS.md rules, DESIGN.md guardrails, denied paths, shipping to main, or asks for an HTML handoff artifact or PR review. " +
      "NOT social chat, lunch plans, announcements, third-person remarks about the bot, or requests naming another person or bot.",
    engagement:
      "Answer directly from the channel guardrail card or tools in 1-3 plain sentences with zero AI tells. If uncertain or already answered by a human, call `no_reply`.",
  },
};

export function formatGoalContext(goal: AmbientGoal): string {
  return [
    `Ambient channel goal (${goal.channelName}):`,
    `Wake when: ${goal.wakeWhen}`,
    `How to engage: ${goal.engagement}`,
  ].join("\n");
}

// Runtime thread/channel mute registry (controlled by `!mute` / `!unmute`)
const mutedThreads = new Set<string>();
const mutedChannels = new Set<string>();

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
