import { connect } from "@vercel/connect/eve";
import { defineMcpClientConnection } from "eve/connections";
import { steered } from "eve/tools/approval";

const DATADOG_CONNECTOR_UID =
  process.env.VERCEL_CONNECT_DATADOG_UID ?? "datadog/bravely-ship-datadog";

/**
 * Per-user Datadog MCP connection for incident triage, APM traces, logs, and latency correlation
 * (mirrors Claude Tag's Datadog alert triage & 502 root-cause investigation).
 */
export default defineMcpClientConnection({
  url: process.env.DATADOG_MCP_URL ?? "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp",
  description:
    "Per-user Datadog MCP connection (query APM traces, error rates, p99 latency monitors, logs, and host metrics).",
  auth: connect({
    connector: DATADOG_CONNECTOR_UID,
    principalType: "user",
    service: "datadog",
    autoProvision: true,
    displayName: "Datadog",
    instructions:
      "Sign in with your Datadog account to query monitors, APM traces, and production logs under your own access scope.",
  }),
  approval: {
    prompt: ({ toolName }) => `Approve Datadog MCP action \`${toolName}\`?`,
    request: async (ctx) => {
      const steeredDecision = await steered()(ctx);
      if (steeredDecision !== undefined) return steeredDecision;
      if (ctx.toolAnnotations?.readOnlyHint === true) return "approved";
      return "user-approval";
    },
  },
});
