import { defineMemory } from "eve/memory";
import { fileMemory } from "eve/memory/file";
import { byPrincipal } from "eve/memory/scope";

/**
 * Persistent per-Slack-channel memory backed by private Vercel Blob (`EVE_MEMORY_BLOB`).
 * Mirrors Claude Tag's channel-scoped durable memory across threads and sessions:
 * team decisions, ownership, quiet/chattiness calibration, and standing channel preferences.
 */
export default defineMemory({
  description:
    "Channel-scoped durable memory across Slack threads. Save confirmed team decisions, ownership notes, " +
    "quiet/chattiness preferences, and standing channel conventions. Never save secrets, tokens, or transient chit-chat.",
  provider: fileMemory({ maxCharacters: 6_000 }),
  scope(ctx) {
    const meta = (ctx.channel?.metadata ?? {}) as Record<string, unknown>;
    const channelId =
      typeof meta.channelId === "string"
        ? meta.channelId
        : typeof ctx.conversation?.space?.id === "string"
          ? ctx.conversation.space.id
          : null;

    if (channelId) {
      return ["channel", channelId];
    }

    const principal = byPrincipal(ctx);
    if (principal) {
      return ["principal", principal];
    }

    return ["channel", "default"];
  },
});
