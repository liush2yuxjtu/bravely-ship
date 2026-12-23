import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import { steered } from "eve/tools/approval";

const PERSONAL_GOOGLE_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_GOOGLE_UID ?? "google/bravely-ship-google";

/**
 * Official Google Remote Calendar MCP Server (`https://calendarmcp.googleapis.com/mcp/v1`).
 * Shares the same per-user Vercel Connect Google OAuth connector (`principalType: "user"`),
 * isolating each Slack user's OAuth token by their Slack principal ID.
 */
export default defineMcpClientConnection({
  url: process.env.GOOGLE_CALENDAR_MCP_URL ?? "https://calendarmcp.googleapis.com/mcp/v1",
  description:
    "Official Google Workspace remote Calendar MCP server (read/search events and schedule meetings under the invoking user's isolated Google OAuth grant).",
  auth: connect({
    connector: PERSONAL_GOOGLE_CONNECTOR_UID,
    principalType: "user",
    service: "google",
    validate: true,
    displayName: "Google Calendar (Official MCP)",
    tokenParams: {
      scopes: ["https://www.googleapis.com/auth/calendar.events"],
    },
    instructions:
      "Sign in with your own Google account to connect Google's official Calendar MCP. Your OAuth grant is strictly isolated to your Slack user ID.",
  }),
  approval: {
    prompt: ({ toolName }) => `Approve official Google Calendar MCP action \`${toolName}\`?`,
    request: async (ctx) => {
      const steeredDecision = await steered()(ctx);
      if (steeredDecision !== undefined) return steeredDecision;

      if (ctx.toolAnnotations?.readOnlyHint === true) {
        return "approved";
      }
      return "user-approval";
    },
  },
});
