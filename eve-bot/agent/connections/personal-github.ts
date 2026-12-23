import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import { steered } from "eve/tools/approval";

const PERSONAL_GITHUB_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_GITHUB_UID ?? "github/bravely-ship-personal";

/**
 * Per-user personal GitHub MCP connection via Vercel Connect (`principalType: "user"`).
 * Each Slack participant authorizes with their own GitHub OAuth grant via a private
 * sign-in card (`interaction.opened`) without sharing tokens with the channel.
 */
export default defineMcpClientConnection({
  url: "https://api.githubcopilot.com/mcp/",
  description:
    "Per-user personal GitHub MCP connection (issues, private repos, pull requests, and reviews under the requester's own GitHub OAuth grant).",
  auth: connect({
    connector: PERSONAL_GITHUB_CONNECTOR_UID,
    principalType: "user",
    service: "github",
    autoProvision: true,
    displayName: "GitHub",
    instructions:
      "Sign in with your personal GitHub account to access private repositories, issues, and PR reviews.",
  }),
  approval: {
    prompt: ({ toolName }) => `Approve personal GitHub MCP action \`${toolName}\`?`,
    request: async (ctx) => {
      if (ctx.toolAnnotations?.readOnlyHint === true) return "approved";
      if (ctx.toolAnnotations?.destructiveHint === true) return "user-approval";
      return steered()(ctx);
    },
  },
});
