import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import { steered } from "eve/tools/approval";

const SALESFORCE_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_SALESFORCE_UID ?? "salesforce/bravely-ship-salesforce";

/**
 * Per-user Salesforce MCP connection for scheduled pipeline digests and CRM lookups
 * (mirrors Claude Tag's weekly Monday 9 AM Salesforce pipeline digest with trend chart).
 */
export default defineMcpClientConnection({
  url: process.env.SALESFORCE_MCP_URL ?? "https://api.salesforce.com/platform/mcp/v1",
  description:
    "Per-user Salesforce MCP connection (query open pipeline, deal stages, renewal risk, and weekly WoW deltas under the caller's own OAuth grant).",
  auth: connect({
    connector: SALESFORCE_CONNECTOR_UID,
    principalType: "user",
    service: "salesforce",
    autoProvision: true,
    displayName: "Salesforce",
    instructions:
      "Sign in with your Salesforce account to query pipeline metrics and deal stage movements under your own permissions.",
  }),
  approval: {
    prompt: ({ toolName }) => `Approve Salesforce MCP action \`${toolName}\`?`,
    request: async (ctx) => {
      const steeredDecision = await steered()(ctx);
      if (steeredDecision !== undefined) return steeredDecision;
      if (ctx.toolAnnotations?.readOnlyHint === true) return "approved";
      return "user-approval";
    },
  },
});
