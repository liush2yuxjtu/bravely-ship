import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import { steered } from "eve/tools/approval";

const SENTRY_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_SENTRY_UID ?? "sentry/bravely-ship-sentry";

/**
 * Per-user Sentry MCP connection for autonomous exception triage, stack-trace inspection,
 * and issue-to-PR reproduction (mirrors Claude Tag's #eng-triage Sentry flow).
 */
export default defineMcpClientConnection({
  url: process.env.SENTRY_MCP_URL ?? "https://mcp.sentry.dev/mcp",
  description:
    "Per-user Sentry MCP connection (inspect issues, stack traces, release regressions, and user impact counts).",
  auth: connect({
    connector: SENTRY_CONNECTOR_UID,
    principalType: "user",
    service: "sentry",
    autoProvision: true,
    displayName: "Sentry",
    instructions:
      "Sign in with your Sentry account to inspect production errors, stack traces, and affected user counts.",
  }),
  approval: {
    prompt: ({ toolName }) => `Approve Sentry MCP action \`${toolName}\`?`,
    request: async (ctx) => {
      const steeredDecision = await steered()(ctx);
      if (steeredDecision !== undefined) return steeredDecision;
      if (ctx.toolAnnotations?.readOnlyHint === true) return "approved";
      return "user-approval";
    },
  },
});
