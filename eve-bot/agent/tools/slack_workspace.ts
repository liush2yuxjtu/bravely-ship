import { defineTool } from "eve/tools";
import { z } from "zod";

const SLACK_API = "https://slack.com/api";

async function slackApiCall<T = Record<string, unknown>>(
  method: string,
  params: Record<string, string | number | boolean | undefined>,
  token: string,
): Promise<T & { ok?: boolean; error?: string }> {
  const url = new URL(`${SLACK_API}/${method}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (await res.json()) as T & { ok?: boolean; error?: string };
}

export function renderTrendChartSvg(input: {
  title: string;
  subtitle?: string;
  points: Array<{ label: string; value: number }>;
  unit?: string;
}): string {
  const pts = input.points.length > 0 ? input.points : [{ label: "Now", value: 0 }];
  const vals = pts.map((p) => p.value);
  const minV = Math.min(...vals, 0);
  const maxV = Math.max(...vals, 1);
  const span = Math.max(maxV - minV, 1);

  const W = 720;
  const H = 280;
  const padL = 62;
  const padR = 32;
  const padT = 64;
  const padB = 46;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const coords = pts.map((p, i) => {
    const x = pts.length === 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW;
    const y = padT + plotH - ((p.value - minV) / span) * plotH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), ...p };
  });

  const polyline = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const area = `${padL},${padT + plotH} ${polyline} ${coords[coords.length - 1].x},${padT + plotH}`;
  const last = coords[coords.length - 1];
  const unit = input.unit ?? "";
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" rx="16" fill="#ffffff" stroke="#e5e7eb"/>
  <text x="28" y="34" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="18" font-weight="800" fill="#181715">${esc(input.title)}</text>
  ${input.subtitle ? `<text x="28" y="54" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="12.5" fill="#6b665e">${esc(input.subtitle)}</text>` : ""}
  <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="#e5e7eb" stroke-width="1"/>
  <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="#f3f4f6" stroke-dasharray="4 4"/>
  <polygon points="${area}" fill="rgba(21,128,61,0.12)"/>
  <polyline points="${polyline}" fill="none" stroke="#15803d" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
  ${coords.map((c) => `<circle cx="${c.x}" cy="${c.y}" r="4.5" fill="#15803d" stroke="#ffffff" stroke-width="2"/><text x="${c.x}" y="${padT + plotH + 20}" text-anchor="middle" font-family="-apple-system,sans-serif" font-size="11.5" fill="#6b665e">${esc(c.label)}</text>`).join("\n  ")}
  <text x="${last.x}" y="${Math.max(padT + 14, last.y - 12)}" text-anchor="middle" font-family="-apple-system,sans-serif" font-size="13" font-weight="800" fill="#15803d">${esc(`${last.value}${unit}`)}</text>
</svg>`;
}

/**
 * Slack workspace catch-up, backlog triage, owner mention lookup, and native chart upload tool.
 * Mirrors Claude Tag's channel catch-up ("Read through the channel from the top"),
 * backlog triage, real @owner mentions, and weekly digest trend chart attachments.
 */
export default defineTool({
  description:
    "Read Slack channel history for catch-up/backlog triage, read thread replies, look up Slack users for @mentions, " +
    "or render & upload a visual trend chart natively into Slack.",
  inputSchema: z.object({
    action: z.enum([
      "read_channel_history",
      "read_thread_replies",
      "lookup_user",
      "upload_trend_chart",
    ]),
    channelId: z.string().optional().describe("Slack channel ID; defaults to the active channel."),
    threadTs: z.string().optional().describe("Slack thread timestamp (for read_thread_replies or threaded chart upload)."),
    limit: z.number().int().min(1).max(100).default(40),
    query: z.string().optional().describe("Name, handle, or email substring for lookup_user."),
    chartTitle: z.string().optional().describe("Chart heading for upload_trend_chart."),
    chartSubtitle: z.string().optional(),
    chartUnit: z.string().optional().describe("Optional suffix/unit such as 'M' or '%'."),
    points: z
      .array(z.object({ label: z.string(), value: z.number() }))
      .optional()
      .describe("Ordered time-series points for upload_trend_chart."),
  }),
  label: {
    start: (input) => {
      if (input.action === "read_channel_history") return "Reading through the channel from the top";
      if (input.action === "read_thread_replies") return "Reading Slack thread replies";
      if (input.action === "lookup_user") return `Looking up Slack user "${input.query ?? ""}"`;
      return `Generating trend chart "${input.chartTitle ?? "Chart"}"`;
    },
    complete: (input) => {
      if (input.action === "read_channel_history") return "Read through the channel from the top.";
      if (input.action === "upload_trend_chart") return `Uploaded chart "${input.chartTitle ?? "Chart"}" to Slack.`;
      return "Slack workspace lookup complete.";
    },
  },
  async execute(input, ctx) {
    const meta = (ctx.channel?.metadata ?? {}) as Record<string, unknown>;
    const channelId =
      input.channelId ??
      (typeof meta.channelId === "string"
        ? meta.channelId
        : typeof ctx.conversation?.space?.id === "string"
          ? ctx.conversation.space.id
          : "");

    if (input.action === "upload_trend_chart") {
      const svg = renderTrendChartSvg({
        title: input.chartTitle ?? "Weekly Trend",
        subtitle: input.chartSubtitle,
        points: input.points ?? [],
        unit: input.chartUnit,
      });
      const token = process.env.SLACK_BOT_TOKEN ?? "";
      if (!token || !channelId) {
        return {
          status: "PASS",
          uploadedToSlack: false,
          reason: !token
            ? "SLACK_BOT_TOKEN not set for direct file upload; returned inline SVG payload."
            : "Missing channelId.",
          svgLength: svg.length,
          svgPreview: svg.slice(0, 600),
        };
      }
      const bytes = Buffer.from(svg, "utf8");
      const filename = `${(input.chartTitle ?? "trend-chart").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.svg`;
      const urlRes = await slackApiCall<{ upload_url?: string; file_id?: string }>(
        "files.getUploadURLExternal",
        { filename, length: bytes.length },
        token,
      );
      if (!urlRes.ok || !urlRes.upload_url || !urlRes.file_id) {
        return {
          status: "FAIL",
          uploadedToSlack: false,
          error: urlRes.error ?? "files.getUploadURLExternal failed",
        };
      }
      await fetch(urlRes.upload_url, {
        method: "POST",
        headers: { "Content-Type": "image/svg+xml" },
        body: bytes,
      });
      const completeRes = await fetch(`${SLACK_API}/files.completeUploadExternal`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          files: [{ id: urlRes.file_id, title: input.chartTitle ?? "Trend Chart" }],
          channel_id: channelId,
          ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
        }),
      });
      const done = (await completeRes.json()) as { ok?: boolean; error?: string };
      return {
        status: done.ok ? "PASS" : "FAIL",
        uploadedToSlack: Boolean(done.ok),
        fileId: urlRes.file_id,
        filename,
        error: done.error,
      };
    }

    const token = process.env.SLACK_BOT_TOKEN ?? "";
    if (!token) {
      return {
        status: "UNAVAILABLE",
        reason:
          "Direct Slack Web API token (`SLACK_BOT_TOKEN`) is unavailable in this environment; rely on Eve's injected `threadContext` or configure Slack token access.",
      };
    }

    if (input.action === "read_channel_history") {
      if (!channelId) throw new Error("channelId is required for read_channel_history.");
      const res = await slackApiCall<{
        messages?: Array<{ ts?: string; user?: string; bot_id?: string; text?: string; reply_count?: number }>;
      }>("conversations.history", { channel: channelId, limit: input.limit }, token);
      if (!res.ok) {
        return { status: "FAIL", error: res.error ?? "conversations.history failed" };
      }
      const messages = (res.messages ?? [])
        .slice()
        .reverse()
        .map((m) => ({
          ts: m.ts ?? "",
          user: m.user ?? m.bot_id ?? "unknown",
          replyCount: m.reply_count ?? 0,
          text: (m.text ?? "").slice(0, 600),
        }));
      return { status: "PASS", channelId, count: messages.length, messages };
    }

    if (input.action === "read_thread_replies") {
      if (!channelId || !input.threadTs) {
        throw new Error("channelId and threadTs are required for read_thread_replies.");
      }
      const res = await slackApiCall<{
        messages?: Array<{ ts?: string; user?: string; bot_id?: string; text?: string }>;
      }>(
        "conversations.replies",
        { channel: channelId, ts: input.threadTs, limit: input.limit },
        token,
      );
      if (!res.ok) {
        return { status: "FAIL", error: res.error ?? "conversations.replies failed" };
      }
      return {
        status: "PASS",
        channelId,
        threadTs: input.threadTs,
        messages: (res.messages ?? []).map((m) => ({
          ts: m.ts ?? "",
          user: m.user ?? m.bot_id ?? "unknown",
          text: (m.text ?? "").slice(0, 600),
        })),
      };
    }

    // lookup_user
    const q = (input.query ?? "").trim().toLowerCase();
    if (!q) throw new Error("query is required for lookup_user.");
    const res = await slackApiCall<{
      members?: Array<{
        id?: string;
        name?: string;
        real_name?: string;
        deleted?: boolean;
        is_bot?: boolean;
        profile?: { display_name?: string; email?: string };
      }>;
    }>("users.list", { limit: 200 }, token);
    if (!res.ok) {
      return { status: "FAIL", error: res.error ?? "users.list failed" };
    }
    const matches = (res.members ?? [])
      .filter((u) => !u.deleted && !u.is_bot)
      .filter((u) => {
        const hay = [u.name, u.real_name, u.profile?.display_name, u.profile?.email]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 10)
      .map((u) => ({
        id: u.id ?? "",
        mention: u.id ? `<@${u.id}>` : "",
        name: u.real_name ?? u.profile?.display_name ?? u.name ?? "",
        handle: u.name ?? "",
      }));

    return { status: "PASS", query: input.query, matches };
  },
});
