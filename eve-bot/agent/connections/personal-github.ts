import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";

const PERSONAL_GITHUB_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_GITHUB_UID ?? "github/bravely-ship-personal";

/**
 * Per-user personal GitHub MCP connection via Vercel Connect (`principalType: "user"` by default).
 * Mirrors Claude Tag's isolated per-participant connector flow: each Slack user signs in with
 * their own OAuth grant (`interaction.opened` sign-in card) without exposing tokens to the channel.
 */
export default defineMcpClientConnection({
  url: "https://api.githubcopilot.com/mcp/",
  description:
    "Per-user personal GitHub MCP connection (issues, private repos, PR reviews under the requester's own GitHub OAuth grant).",
  auth: connect(PERSONAL_GITHUB_CONNECTOR_UID),
});
