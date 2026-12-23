import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import { steered } from "eve/tools/approval";

const PERSONAL_GOOGLE_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_GOOGLE_UID ?? "google/bravely-ship-google";

/**
 * Official Google Remote Gmail MCP Server (`https://gmailmcp.googleapis.com/mcp/v1`).
 *
 * Security isolation model (multi-user Slack):
 * 1. `principalType: "user"`: Every Slack user completes their own Google OAuth consent
 *    via a private sign-in card. Tokens are isolated per `principalId` in Vercel Connect's vault.
 *    Teammates cannot invoke another user's Gmail grant.
 * 2. Confused-deputy defense: `validate: true` re-checks revoked grants, `steered()` forces
 *    explicit owner approval if another user steers an active turn, and write/send/trash tools
 *    always require explicit `user-approval`.
 */
export default defineMcpClientConnection({
  url: process.env.GOOGLE_GMAIL_MCP_URL ?? "https://gmailmcp.googleapis.com/mcp/v1",
  description:
    "Official Google Workspace remote Gmail MCP server (search/read threads, labels, drafts, and replies under the invoking user's isolated Google OAuth grant).",
  auth: connect({
    connector: PERSONAL_GOOGLE_CONNECTOR_UID,
    principalType: "user",
    service: "google",
    validate: true,
    displayName: "Google Gmail (Official MCP)",
    tokenParams: {
      scopes: [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.compose",
      ],
    },
    instructions:
      "Sign in with your own Google account to connect Google's official Gmail MCP. Your OAuth grant is strictly isolated to your Slack user ID.",
  }),
  approval: {
    prompt: ({ toolName }) => `Approve official Gmail MCP action \`${toolName}\` on your own mailbox?`,
    request: async (ctx) => {
      // Never allow another participant steering an active turn to silently invoke the owner's Gmail
      const steeredDecision = await steered()(ctx);
      if (steeredDecision !== undefined) return steeredDecision;

      if (ctx.toolAnnotations?.readOnlyHint === true) {
        return "approved";
      }
      // Require explicit owner approval for any send, draft, trash, label, or unknown mutation
      return "user-approval";
    },
  },
});
