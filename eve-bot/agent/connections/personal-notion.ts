import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import { steered } from "eve/tools/approval";

const PERSONAL_NOTION_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_NOTION_UID ?? "notion/bravely-ship-notion-mcp";

/**
 * Per-user personal Notion MCP connection via Vercel Connect (`principalType: "user"`).
 * Supports Vercel Connect automatic OAuth registration (`autoProvision: true`).
 */
export default defineMcpClientConnection({
  url: "https://mcp.notion.com/mcp",
  description:
    "Per-user Notion MCP connection (search, read, and update Notion pages and databases under the requester's own Notion OAuth grant).",
  auth: connect({
    connector: PERSONAL_NOTION_CONNECTOR_UID,
    principalType: "user",
    service: "notion",
    autoProvision: true,
    displayName: "Notion",
    instructions:
      "Sign in with your Notion account to search and edit workspace docs under your own OAuth grant.",
  }),
  approval: {
    prompt: ({ toolName }) => `Approve personal Notion MCP action \`${toolName}\`?`,
    request: async (ctx) => {
      if (ctx.toolAnnotations?.readOnlyHint === true) return "approved";
      if (ctx.toolAnnotations?.destructiveHint === true) return "user-approval";
      return steered()(ctx);
    },
  },
});
