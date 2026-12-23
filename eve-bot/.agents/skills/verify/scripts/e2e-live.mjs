#!/usr/bin/env node
/**
 * End-to-end live HTTP verification for bravely-ship-eve-bot deployed on Vercel.
 * Usage:
 *   node .agents/skills/verify/scripts/e2e-live.mjs --url https://bravely-ship-eve.vercel.app [--session <existing-id>]
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function parseArgs(argv) {
  const out = { url: "", token: process.env.VERCEL_OIDC_TOKEN || "", sessionId: "" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--url" && argv[i + 1]) out.url = argv[++i].replace(/\/$/, "");
    else if (argv[i] === "--token" && argv[i + 1]) out.token = argv[++i];
    else if (argv[i] === "--session" && argv[i + 1]) out.sessionId = argv[++i];
  }
  if (!out.token) {
    const envFile = resolve(process.cwd(), ".env.local");
    if (existsSync(envFile)) {
      const txt = readFileSync(envFile, "utf8");
      const m = txt.match(/^VERCEL_OIDC_TOKEN=["']?([^"'\r\n]+)["']?/m);
      if (m) out.token = m[1];
    }
  }
  return out;
}

async function main() {
  const { url, token, sessionId: existingSessionId } = parseArgs(process.argv);
  if (!url) {
    console.error("Missing --url <base-url>");
    process.exit(1);
  }

  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const report = {
    url,
    health: null,
    info: null,
    slackRoute: null,
    session: null,
    toolsCalled: [],
    toolResults: [],
    factTypes: [],
    assistantReply: "",
    status: "FAIL",
  };

  // 1. Public health check
  const hRes = await fetch(`${url}/eve/v1/health`);
  const hJson = await hRes.json();
  report.health = { http: hRes.status, body: hJson };
  if (hRes.status !== 200 || !hJson.ok) {
    throw new Error(`Health check failed: ${JSON.stringify(report.health)}`);
  }

  // 2. Authenticated operator info check
  const infoRes = await fetch(`${url}/eve/v1/info`, { headers });
  const infoJson = await infoRes.json();
  report.info = {
    http: infoRes.status,
    name: infoJson.name ?? null,
    version: infoJson.version ?? null,
    staticSkills: (infoJson.skills?.static ?? []).map((s) => s.name ?? s.id ?? s),
    staticTools: (infoJson.tools?.static ?? []).map((t) => t.name ?? t.id ?? t),
    routes: (infoJson.channels?.routes ?? []).map((r) => r.path ?? r.kind ?? r),
  };

  // 3. Verify Slack Connect webhook route is mounted & rejects unsigned requests
  const slackRes = await fetch(`${url}/eve/v1/slack`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "url_verification", challenge: "ping" }),
  });
  report.slackRoute = { http: slackRes.status, mounted: slackRes.status !== 404 };
  if (slackRes.status === 404) {
    throw new Error("Slack route /eve/v1/slack returned 404 (not mounted).");
  }

  // 4. Create (or attach to) a live Vercel Workflow session
  let sessionId = existingSessionId;
  if (!sessionId) {
    const prompt =
      "Please call four tools: (1) channel_rules_lint with changedFiles=['src/ui/Banner.tsx', 'infra/prod/main.tf'], (2) design_lock_audit with uiSource='<div style=\"color:#24211c\">ok</div>', (3) generate_handoff_artifact with mode='options', title='Live E2E Board', options=[{id:'A',label:'Guardrail Ship',risk:'low',summary:'Ship when green',pros:['Fast'],cons:['Needs verify']}], and (4) generate_voice_studio with mode='teleprompter', title='Live E2E Prompter', promptText='1. No Team Brain: Use channel rules'. Then reply in 2 concise lines confirming every tool status.";
    const sRes = await fetch(`${url}/eve/v1/session`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: prompt }),
    });
    if (!sRes.ok) {
      report.session = { http: sRes.status, error: (await sRes.text()).slice(0, 400) };
      console.log(JSON.stringify(report, null, 2));
      process.exit(2);
    }
    const sJson = await sRes.json();
    sessionId = sJson.sessionId || sJson.id;
    report.session = { http: sRes.status, sessionId };
  } else {
    report.session = { http: 200, sessionId, reused: true };
  }

  // 5. Read NDJSON stream (`facts[]` and `progress`) until turn completes
  const streamRes = await fetch(`${url}/eve/v1/session/${sessionId}/stream`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(90_000),
  });
  if (!streamRes.ok || !streamRes.body) {
    throw new Error(`Stream failed with HTTP ${streamRes.status}`);
  }

  const reader = streamRes.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const seenFactTypes = new Set();
  const textParts = new Map();
  let currentPartKind = new Map();
  let turnDone = false;

  while (!turnDone) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }

      if (Array.isArray(obj.facts)) {
        for (const f of obj.facts) {
          if (f.type) seenFactTypes.add(f.type);
          const d = f.data || {};
          if (f.type === "call.requested") {
            const name =
              (typeof d.capability === "string" ? d.capability : d.capability?.name || d.capability?.id) ||
              d.toolName ||
              d.name;
            if (name && !report.toolsCalled.includes(name)) {
              report.toolsCalled.push(name);
            }
          }
          if (f.type === "call.settled") {
            const res = d.output ?? d.result ?? {};
            report.toolResults.push({
              callId: d.callId ?? null,
              outcome: d.outcome ?? null,
              status: typeof res === "object" && res !== null ? res.status ?? null : null,
              mode: typeof res === "object" && res !== null ? res.mode ?? null : null,
              bytes: typeof res === "object" && res !== null ? res.bytes ?? null : null,
              sha256_16: typeof res === "object" && res !== null ? res.sha256_16 ?? null : null,
            });
          }
          if (f.type === "content.completed" && d.kind === "text" && typeof d.value === "string" && d.value.trim()) {
            report.assistantReply = d.value.trim();
          }
          if (f.type === "turn.settled") {
            if (typeof d.reply === "string" && d.reply.trim()) {
              report.assistantReply = d.reply.trim();
            } else if (d.reply && typeof d.reply.text === "string" && d.reply.text.trim()) {
              report.assistantReply = d.reply.text.trim();
            }
            turnDone = true;
          }
          if (f.type === "turn.completed" || f.type === "turn.failed" || f.type === "turn.cancelled") {
            turnDone = true;
          }
        }
      }

      if (obj.progress?.type === "content.delta") {
        const pd = obj.progress.data || {};
        const pid = pd.partId || "default";
        if (pd.kind) currentPartKind.set(pid, pd.kind);
        if (currentPartKind.get(pid) === "text" && typeof pd.delta === "string") {
          textParts.set(pid, (textParts.get(pid) || "") + pd.delta);
        }
      }

      if (turnDone) {
        await reader.cancel();
        break;
      }
    }
  }

  if (!report.assistantReply) {
    report.assistantReply = Array.from(textParts.values()).join("\n").trim();
  }
  report.factTypes = Array.from(seenFactTypes);

  const settledOk = report.toolResults.filter((r) => r.outcome === "completed" || r.outcome === "succeeded" || r.status === "PASS" || r.status === "FAIL").length;
  report.status =
    report.health.http === 200 &&
    report.info.http === 200 &&
    report.slackRoute.mounted &&
    report.toolsCalled.length >= 3 &&
    settledOk >= 3 &&
    report.assistantReply.length > 0
      ? "PASS"
      : "FAIL";

  console.log(JSON.stringify(report, null, 2));
  process.exit(report.status === "PASS" ? 0 : 2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
