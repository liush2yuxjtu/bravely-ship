import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import { steered } from "eve/tools/approval";

const PERSONAL_LINEAR_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_LINEAR_UID ?? "linear/bravely-ship-linear-mcp";

/**
 * Per-user personal Linear MCP connection via Vercel Connect (`principalType: "user"`).
 * Supports Vercel Connect automatic OAuth registration (`autoProvision: true`).
 */
export default defineMcpClientConnection({
  url: "https://mcp.linear.app/mcp",
  description:
    "Per-user Linear MCP connection (issues, projects, cycles, and comments under the requester's own Linear OAuth grant).",
  auth: connect({
    connector: PERSONAL_LINEAR_CONNECTOR_UID,
    principalType: "user",
    service: "linear",
    autoProvision: true,
    displayName: "Linear",
    instructions:
      "Sign in with your Linear account to search, triage, and update issues under your own OAuth grant.",
  }),
  approval: {
    prompt: ({ toolName }) => `Approve personal Linear MCP action \`${toolName}\`?`,
    request: async (ctx) => {
      if (ctx.toolAnnotations?.readOnlyHint === true) return "approved";
      if (ctx.toolAnnotations?.destructiveHint === true) return "user-approval";
      return steered()(ctx);
    },
  },
});
