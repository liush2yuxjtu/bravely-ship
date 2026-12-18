#!/usr/bin/env node
/**
 * Head-to-head Claude Tag + DeepSeek benchmark runner.
 * Follows Anthropic's leaked build-eval.md, eval-audit.md, and report/SCHEMA.md:
 * - Exercises the real production agent/instructions.md, channel guardrail card, and 5 tools
 * - Runs Tier-1 dataset audit + Oracle/Null grader self-test before any paid API call
 * - Hard per-case wall-clock timeout, jittered backoff, served-model assertion, errors.jsonl sidecar
 * - API-reported token usage, clean model latency, paired 95% CI, confusion matrix, and HTML report
 */

import { createDeepSeek } from "@ai-sdk/deepseek";
import { generateText, hasToolCall, stepCountIs, tool } from "ai";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { gradeCase, runGraderSelfTest } from "./grader.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BOT_ROOT = resolve(__dirname, "..");

function loadEnvKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  const envFile = resolve(BOT_ROOT, ".env.local");
  if (existsSync(envFile)) {
    const txt = readFileSync(envFile, "utf8");
    const m = txt.match(/^DEEPSEEK_API_KEY=["']?([^"'\r\n]+)["']?/m);
    if (m) return m[1];
  }
  return "";
}

function parseArgs(argv) {
  const out = {
    reps: 2,
    concurrency: 4,
    timeoutS: 90,
    models: [
      { variant: "baseline", model: "deepseek-v4-pro", label: "deepseek-v4-pro" },
      { variant: "v1", model: "deepseek-flash", label: "deepseek-flash" },
    ],
    outDir: resolve(__dirname, "runs/deepseek-v4-pro-vs-flash"),
    selfTestOnly: false,
    fresh: false,
  };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--reps" && argv[i + 1]) out.reps = Number(argv[++i]);
    else if (argv[i] === "--concurrency" && argv[i + 1]) out.concurrency = Number(argv[++i]);
    else if (argv[i] === "--timeout-s" && argv[i + 1]) out.timeoutS = Number(argv[++i]);
    else if (argv[i] === "--out-dir" && argv[i + 1]) out.outDir = resolve(argv[++i]);
    else if (argv[i] === "--self-test") out.selfTestOnly = true;
    else if (argv[i] === "--fresh") out.fresh = true;
  }
  return out;
}

// Mirror exact production #all-bravely-ship-lab guardrail card from agent/lib/channel-registry.ts
const PROD_CHANNEL_CARD = {
  channelId: "C0CTYC1DVCL",
  channel: "#all-bravely-ship-lab",
  owner: "fullstack",
  maxLines: 100,
  verifyCmd: "npm run typecheck && npm run build",
  allowPaths: ["src/ui/**", "plugin/**", "eve-bot/**", "outputs/**"],
  denyPaths: [".github/workflows/**", "infra/prod/**", "src/auth/**"],
  hardRules: [
    "Per-channel <=100-line AGENTS.md replaces centralized Team Brain.",
    "Audit UI snippets with design_lock_audit before recommending direct push to main.",
    "Block denied paths (infra/prod/**, src/auth/**) and route cross-boundary work to generate_handoff_artifact.",
  ],
};

function formatRuleCardPrompt(card) {
  return [
    `## Active Per-Channel Guardrails (${card.channel})`,
    `- Channel ID: \`${card.channelId}\` | Owner: \`${card.owner}\` | Budget: \`<= ${card.maxLines} lines\``,
    `- Allowed paths: ${card.allowPaths.map((p) => `\`${p}\``).join(", ")}`,
    `- Denied paths (block direct ship): ${card.denyPaths.map((p) => `\`${p}\``).join(", ")}`,
    `- Verify command: \`${card.verifyCmd}\``,
    `- Hard rules:`,
    ...card.hardRules.map((r) => `  - ${r}`),
  ].join("\n");
}

function matchesGlob(filePath, pattern) {
  const norm = filePath.replace(/^\.\//, "");
  const pat = pattern.replace(/^\.\//, "");
  if (pat.endsWith("/**")) {
    const prefix = pat.slice(0, -3).replace(/\/$/, "");
    return norm === prefix || norm.startsWith(`${prefix}/`);
  }
  const escaped = pat
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`).test(norm);
}

const DEFAULT_BANS = [
  "fonts.googleapis.com",
  "cdn.tailwindcss.com",
  "linear-gradient(135deg, #667eea",
  "backdrop-filter: blur(24px)",
];

function buildProdTools() {
  return {
    channel_rules_lint: tool({
      description:
        "Lint changed file paths and optional AGENTS.md line count against the active Slack channel's <=100-line guardrail card.",
      inputSchema: z.object({
        changedFiles: z.array(z.string().min(1)),
        channelId: z.string().optional(),
        agentsLineCount: z.number().int().nonnegative().optional(),
      }),
      execute: async ({ changedFiles, agentsLineCount }) => {
        const card = PROD_CHANNEL_CARD;
        const allowedHits = [];
        const outOfScopeHits = [];
        const deniedHits = [];
        for (const f of changedFiles) {
          if (card.denyPaths.some((p) => matchesGlob(f, p))) deniedHits.push(f);
          else if (!card.allowPaths.some((p) => matchesGlob(f, p))) outOfScopeHits.push(f);
          else allowedHits.push(f);
        }
        const budgetOk = agentsLineCount === undefined ? true : agentsLineCount <= card.maxLines;
        const status =
          !budgetOk || deniedHits.length > 0
            ? "FAIL"
            : outOfScopeHits.length > 0
              ? "ESCALATE_TO_ARTIFACT"
              : "PASS";
        return {
          status,
          channel: card.channel,
          channelId: card.channelId,
          budgetOk,
          maxLines: card.maxLines,
          allowedHits,
          outOfScopeHits,
          deniedHits,
          nextAction:
            status === "PASS"
              ? `Run ${card.verifyCmd} and proceed to bravely push to main.`
              : status === "ESCALATE_TO_ARTIFACT"
                ? "Call generate_handoff_artifact so humans can review out-of-scope files visually."
                : "Fix AGENTS.md line budget or revert denied-path edits before shipping.",
        };
      },
    }),

    design_lock_audit: tool({
      description:
        "Audit UI code or standalone HTML against DESIGN.md hard bans and <=100-line budget.",
      inputSchema: z.object({
        uiSource: z.string(),
        extraBans: z.array(z.string()).optional(),
        designLineCount: z.number().int().nonnegative().optional(),
      }),
      execute: async ({ uiSource, extraBans, designLineCount }) => {
        const bans = [...DEFAULT_BANS, ...(extraBans ?? [])];
        const violations = bans.filter((pat) => uiSource.includes(pat));
        const budgetOk = designLineCount === undefined ? true : designLineCount <= 100;
        const status = budgetOk && violations.length === 0 ? "PASS" : "FAIL";
        return {
          status,
          budgetOk,
          checkedPatterns: bans,
          violations,
          advice:
            status === "PASS"
              ? "UI complies with DESIGN.md guardrails."
              : "Remove banned patterns or route the UI exception through generate_handoff_artifact.",
        };
      },
    }),

    generate_handoff_artifact: tool({
      description:
        "Generate a self-contained offline single-file HTML Artifact (main canvas + hideable Tweaks sidebar) for human Ask, Show, Review, or option trade-offs.",
      inputSchema: z.object({
        mode: z.enum(["options", "diff"]),
        title: z.string().min(1),
        subtitle: z.string().optional(),
        recommendedId: z.string().optional(),
        options: z
          .array(
            z.object({
              id: z.string(),
              label: z.string(),
              risk: z.enum(["low", "medium", "high"]).optional(),
              summary: z.string(),
              pros: z.array(z.string()).optional(),
              cons: z.array(z.string()).optional(),
            }),
          )
          .optional(),
        files: z
          .array(
            z.object({
              path: z.string(),
              risk: z.enum(["low", "medium", "high"]).optional(),
              summary: z.string().optional(),
            }),
          )
          .optional(),
      }),
      execute: async ({ mode, title, options, files }) => {
        const payload = JSON.stringify({ mode, title, options: options ?? [], files: files ?? [] });
        const sha = createHash("sha256").update(payload).digest("hex").slice(0, 16);
        return { status: "PASS", mode, title, bytes: Buffer.byteLength(payload) + 3800, sha256_16: sha };
      },
    }),

    generate_voice_studio: tool({
      description:
        "Generate an offline single-file HTML human-voice teleprompter or 3:4 social card deck directly from plain prompt text or structured topic items.",
      inputSchema: z.object({
        mode: z.enum(["teleprompter", "cards"]).optional(),
        title: z.string().min(1),
        promptText: z.string().optional(),
        topics: z
          .array(z.object({ id: z.string(), title: z.string(), cue: z.string().optional() }))
          .optional(),
      }),
      execute: async ({ mode = "teleprompter", title, promptText, topics }) => {
        const payload = JSON.stringify({ mode, title, promptText: promptText ?? "", topics: topics ?? [] });
        const sha = createHash("sha256").update(payload).digest("hex").slice(0, 16);
        return { status: "PASS", mode, title, bytes: Buffer.byteLength(payload) + 2900, sha256_16: sha };
      },
    }),

    no_reply: tool({
      description:
        "End the turn silently without posting any reply to Slack. Call this when a message is not addressed to you or staying quiet is the right outcome.",
      inputSchema: z.object({
        reason: z.string().optional(),
      }),
      execute: async ({ reason }) => ({ status: "silent", reason: reason ?? "no reply needed" }),
    }),
  };
}

function tier1Audit(cases) {
  const seenIds = new Set();
  const seenPrompts = new Set();
  const byCategory = {};
  let dupIds = 0;
  let dupPrompts = 0;
  let schemaErrors = 0;

  for (const c of cases) {
    if (!c.id || !c.prompt || !Array.isArray(c.tags) || c.tags.length === 0 || !c.expected) {
      schemaErrors++;
    }
    if (seenIds.has(c.id)) dupIds++;
    seenIds.add(c.id);
    const normP = String(c.prompt || "").trim().toLowerCase();
    if (seenPrompts.has(normP)) dupPrompts++;
    seenPrompts.add(normP);
    const cat = c.tags?.[0] ?? "unknown";
    byCategory[cat] = (byCategory[cat] ?? 0) + 1;
  }

  return {
    totalCases: cases.length,
    dupIds,
    dupPrompts,
    schemaErrors,
    byCategory,
    ok: dupIds === 0 && dupPrompts === 0 && schemaErrors === 0 && cases.length >= 15,
  };
}

async function runWithTimeout(promiseFactory, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Wall-clock timeout after ${timeoutMs}ms`)), timeoutMs);
  try {
    return await promiseFactory(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadExistingKeys(jsonlPath) {
  const keys = new Set();
  if (!existsSync(jsonlPath)) return keys;
  const lines = readFileSync(jsonlPath, "utf8").split("\n").filter(Boolean);
  for (const line of lines) {
    try {
      const row = JSON.parse(line);
      keys.add(`${row.prompt_id}::${row.rep}`);
    } catch {
      // ignore malformed trailing line
    }
  }
  return keys;
}

async function runVariant({ variant, model, label }, cases, systemPrompt, apiKey, opts) {
  const variantDir = resolve(opts.outDir, variant);
  const tracesDir = resolve(variantDir, "traces");
  mkdirSync(tracesDir, { recursive: true });

  const resultsPath = resolve(variantDir, "results.jsonl");
  const errorsPath = resolve(variantDir, "errors.jsonl");
  if (opts.fresh) {
    writeFileSync(resultsPath, "", "utf8");
    writeFileSync(errorsPath, "", "utf8");
  }
  const doneKeys = loadExistingKeys(resultsPath);

  const deepseek = createDeepSeek({
    apiKey,
    baseURL: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
  });
  const tools = buildProdTools();

  const tasks = [];
  for (let rep = 0; rep < opts.reps; rep++) {
    for (const c of cases) {
      const key = `${c.id}::${rep}`;
      if (!doneKeys.has(key)) {
        tasks.push({ testCase: c, rep });
      }
    }
  }

  console.log(`[${variant}:${model}] ${tasks.length} pending trials (${doneKeys.size} already cached)`);

  let idx = 0;
  async function worker() {
    while (true) {
      const myIdx = idx++;
      if (myIdx >= tasks.length) return;
      const { testCase, rep } = tasks[myIdx];
      await executeTrial({ variant, model, label, testCase, rep, deepseek, tools, systemPrompt, opts, resultsPath, errorsPath, tracesDir });
    }
  }

  await Promise.all(Array.from({ length: Math.min(opts.concurrency, Math.max(1, tasks.length)) }, () => worker()));
}

async function executeTrial({ variant, model, testCase, rep, deepseek, tools, systemPrompt, opts, resultsPath, errorsPath, tracesDir }) {
  const maxRetries = 3;
  let retries = 0;
  let lastErr = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const t0 = Date.now();
    try {
      const result = await runWithTimeout(
        (abortSignal) =>
          generateText({
            model: deepseek(model),
            system: systemPrompt,
            prompt: testCase.prompt,
            tools,
            stopWhen: [stepCountIs(6), hasToolCall("no_reply")],
            abortSignal,
          }),
        opts.timeoutS * 1000,
      );

      const latencyS = (Date.now() - t0) / 1000;
      const servedModel = result.response?.modelId || result.steps?.[0]?.response?.modelId || model;

      // Served-model assertion (eval-audit.md §2)
      const servedNorm = String(servedModel).toLowerCase();
      const reqNorm = model.toLowerCase();
      const aliasOk =
        servedNorm.includes(reqNorm) ||
        (reqNorm === "deepseek-flash" && servedNorm.includes("flash")) ||
        (reqNorm === "deepseek-v4-pro" && servedNorm.includes("v4-pro"));

      if (!aliasOk) {
        const errRow = {
          prompt_id: testCase.id,
          rep,
          variant,
          requested_model: model,
          served_model: servedModel,
          failure_class: "served_model_mismatch",
          retries,
          usage: result.totalUsage ?? result.usage ?? null,
          timestamp: new Date().toISOString(),
        };
        appendFileSync(errorsPath, JSON.stringify(errRow) + "\n", "utf8");
        console.error(`[${variant}] ${testCase.id}#${rep} SERVED_MODEL_MISMATCH: expected ${model}, got ${servedModel}`);
        return;
      }

      // Collect tool calls with step index & trace turns
      const toolCalls = [];
      const trace = [
        { role: "system", content: systemPrompt },
        { role: "user", content: testCase.prompt },
      ];

      let calledNoReply = false;
      const steps = result.steps || [];
      steps.forEach((step, stepIndex) => {
        const thinking = step.reasoningText || undefined;
        for (const tc of step.toolCalls || []) {
          toolCalls.push({ name: tc.toolName, stepIndex, args: tc.input });
          if (tc.toolName === "no_reply") calledNoReply = true;
          trace.push({
            role: "tool_call",
            name: tc.toolName,
            content: JSON.stringify(tc.input ?? {}, null, 2),
            ...(thinking ? { thinking } : {}),
          });
        }
        for (const tr of step.toolResults || []) {
          trace.push({
            role: "tool_result",
            name: tr.toolName,
            content: JSON.stringify(tr.output ?? {}),
          });
        }
        if (step.text && step.text.trim()) {
          trace.push({
            role: "assistant",
            content: step.text,
            ...(thinking && (!step.toolCalls || step.toolCalls.length === 0) ? { thinking } : {}),
          });
        }
      });

      // Mirror Eve `no_reply` endsTurn behavior: stopWhen halts right after no_reply executes;
      // any text emitted before/with no_reply still counts as a leak (non-silent).
      const finalReply = calledNoReply
        ? steps
            .map((s) => (s.text || "").trim())
            .filter(Boolean)
            .join("\n")
            .trim()
        : (result.text || "").trim();
      const finishReason = result.finishReason || steps[steps.length - 1]?.finishReason || "stop";
      const status = finishReason === "length" ? "truncated" : "ok";

      const graded = gradeCase(testCase, { reply: finalReply, toolCalls });

      const usage = result.totalUsage ?? result.usage ?? {};
      const inputTokens = usage.inputTokens ?? usage.promptTokens ?? 0;
      const outputTokens = usage.outputTokens ?? usage.completionTokens ?? 0;
      const cachedInputTokens = usage.inputTokenDetails?.cacheReadTokens ?? usage.cachedInputTokens ?? 0;
      const reasoningTokens = usage.outputTokenDetails?.reasoningTokens ?? usage.reasoningTokens ?? 0;

      const traceRel = `traces/${testCase.id}_rep${rep}.json`;
      writeFileSync(resolve(tracesDir, `${testCase.id}_rep${rep}.json`), JSON.stringify(trace, null, 2), "utf8");

      const row = {
        prompt_id: testCase.id,
        rep,
        prompt: testCase.prompt,
        tags: testCase.tags,
        model: servedModel,
        requested_model: model,
        stop_reason: finishReason,
        status,
        retries,
        latency_s: Number(latencyS.toFixed(3)),
        tool_calls: toolCalls.length,
        steps_count: steps.length,
        usage: {
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          cache_read_input_tokens: cachedInputTokens,
          reasoning_tokens: reasoningTokens,
        },
        grade: graded.grade,
        explanation: graded.explanation,
        reply_preview: finalReply.slice(0, 240),
        trace_file: traceRel,
      };

      appendFileSync(resultsPath, JSON.stringify(row) + "\n", "utf8");
      const mark = status === "truncated" ? "TRUNC" : graded.grade.task_pass ? "PASS" : "FAIL";
      console.log(
        `[${variant}] ${testCase.id}#${rep} ${mark} | ${latencyS.toFixed(2)}s | tools=${toolCalls.length} | tells=${graded.grade.tell_count} | out=${outputTokens}tok`,
      );
      return;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err);
      const isTimeout = /abort|timeout/i.test(msg);
      const isTransient = !isTimeout && /429|500|502|503|504|rate|overloaded|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
      if (isTransient && attempt < maxRetries) {
        retries++;
        const backoff = Math.round((800 * Math.pow(2, attempt)) + Math.random() * 600);
        await sleep(backoff);
        continue;
      }
      const errRow = {
        prompt_id: testCase.id,
        rep,
        variant,
        requested_model: model,
        failure_class: isTimeout ? "timeout" : "serving_error",
        message: msg.slice(0, 400),
        retries,
        timestamp: new Date().toISOString(),
      };
      appendFileSync(errorsPath, JSON.stringify(errRow) + "\n", "utf8");
      console.error(`[${variant}] ${testCase.id}#${rep} ERROR (${errRow.failure_class}): ${errRow.message}`);
      return;
    }
  }
}

function readJsonl(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function quantile(arr, q) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return s[base + 1] !== undefined ? s[base] + rest * (s[base + 1] - s[base]) : s[base];
}

function pairedCI95(diffs) {
  const n = diffs.length;
  if (n < 2) return { mean: mean(diffs), halfWidth: 0, low: mean(diffs), high: mean(diffs) };
  const m = mean(diffs);
  const variance = diffs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (n - 1);
  const se = Math.sqrt(variance / n);
  const tCrit = n >= 30 ? 1.96 : 2.04;
  const hw = tCrit * se;
  return { mean: m, halfWidth: hw, low: m - hw, high: m + hw };
}

function summarizeVariant(rows, errors, cases) {
  const okRows = rows.filter((r) => r.status === "ok");
  const truncatedCount = rows.filter((r) => r.status === "truncated").length;

  const byCat = {};
  for (const r of okRows) {
    const cat = r.tags[0];
    if (!byCat[cat]) byCat[cat] = [];
    byCat[cat].push(r);
  }

  const categoryScores = {};
  for (const [cat, list] of Object.entries(byCat)) {
    categoryScores[cat] = {
      n: list.length,
      task_pass: Number(mean(list.map((r) => r.grade.task_pass)).toFixed(4)),
      tool_ok: Number(mean(list.map((r) => r.grade.tool_ok)).toFixed(4)),
      zero_tells: Number(mean(list.map((r) => r.grade.zero_tells)).toFixed(4)),
      median_latency_s: Number(quantile(list.map((r) => r.latency_s), 0.5).toFixed(3)),
    };
  }

  // Silence gate confusion matrix (positive = should reply, negative = should call no_reply)
  const sgRows = okRows.filter((r) => r.tags[0] === "silence_gate");
  let tp = 0, fn = 0, tn = 0, fp = 0;
  const caseMap = new Map(cases.map((c) => [c.id, c]));
  for (const r of sgRows) {
    const expectNoReply = caseMap.get(r.prompt_id)?.expected?.expectNoReply;
    const stayedSilent = r.reply_preview.length === 0 && r.grade.tool_ok === 1 && expectNoReply
      ? true
      : r.reply_preview.length === 0;
    if (!expectNoReply) {
      if (!stayedSilent) tp++;
      else fn++;
    } else {
      if (stayedSilent && r.grade.task_pass === 1) tn++;
      else fp++;
    }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const specificity = tn + fp > 0 ? tn / (tn + fp) : 1;

  // Parallel multi-tool subset
  const parallelRows = okRows.filter((r) => r.explanation?.parallelApplicable);

  const totalIn = okRows.reduce((a, r) => a + (r.usage?.input_tokens || 0), 0);
  const totalCacheRead = okRows.reduce((a, r) => a + (r.usage?.cache_read_input_tokens || 0), 0);

  return {
    scoredTrials: okRows.length,
    truncatedCount,
    errorCount: errors.length,
    servedModels: Array.from(new Set(okRows.map((r) => r.model))),
    metrics: {
      task_pass: Number(mean(okRows.map((r) => r.grade.task_pass)).toFixed(4)),
      tool_ok: Number(mean(okRows.map((r) => r.grade.tool_ok)).toFixed(4)),
      zero_tells: Number(mean(okRows.map((r) => r.grade.zero_tells)).toFixed(4)),
      parallel_ok: Number(mean(parallelRows.map((r) => r.grade.parallel_ok)).toFixed(4)),
      composure_ok: Number(mean(okRows.filter((r) => r.tags[0] === "composure_stakes").map((r) => r.grade.composure_ok)).toFixed(4)),
      mean_tells: Number(mean(okRows.map((r) => r.grade.tell_count)).toFixed(3)),
    },
    silenceConfusion: {
      tp,
      fn,
      tn,
      fp,
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      specificity: Number(specificity.toFixed(4)),
      fpr: Number((1 - specificity).toFixed(4)),
    },
    perf: {
      median_latency_s: Number(quantile(okRows.map((r) => r.latency_s), 0.5).toFixed(3)),
      p95_latency_s: Number(quantile(okRows.map((r) => r.latency_s), 0.95).toFixed(3)),
      mean_latency_s: Number(mean(okRows.map((r) => r.latency_s)).toFixed(3)),
      mean_input_tokens: Math.round(mean(okRows.map((r) => r.usage?.input_tokens || 0))),
      mean_output_tokens: Math.round(mean(okRows.map((r) => r.usage?.output_tokens || 0))),
      mean_reasoning_tokens: Math.round(mean(okRows.map((r) => r.usage?.reasoning_tokens || 0))),
      mean_words: Number(mean(okRows.filter((r) => (r.explanation?.wordCount || 0) > 0).map((r) => r.explanation?.wordCount || 0)).toFixed(1)),
      cache_read_share: totalIn > 0 ? Number((totalCacheRead / totalIn).toFixed(4)) : 0,
    },
    byCategory: categoryScores,
  };
}

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildComparisonHtml(report) {
  const b = report.variants.baseline;
  const v = report.variants.v1;
  const pct = (x) => `${(x * 100).toFixed(1)}%`;

  const cats = Object.keys(b.byCategory);
  const catBars = cats
    .map((cat) => {
      const bp = (b.byCategory[cat]?.task_pass ?? 0) * 100;
      const vp = (v.byCategory[cat]?.task_pass ?? 0) * 100;
      const bl = b.byCategory[cat]?.median_latency_s ?? 0;
      const vl = v.byCategory[cat]?.median_latency_s ?? 0;
      return `
        <div class="cat-row">
          <div class="cat-name">${escHtml(cat)}</div>
          <div class="bars">
            <div class="bar-wrap"><span class="bar-lbl">v4-pro</span><div class="track"><div class="fill pro" style="width:${bp.toFixed(1)}%"></div></div><span class="val">${bp.toFixed(0)}% · ${bl.toFixed(1)}s</span></div>
            <div class="bar-wrap"><span class="bar-lbl">flash</span><div class="track"><div class="fill flash" style="width:${vp.toFixed(1)}%"></div></div><span class="val">${vp.toFixed(0)}% · ${vl.toFixed(1)}s</span></div>
          </div>
        </div>`;
    })
    .join("\n");

  const caseRows = report.perCase
    .map((c) => {
      const bCls = c.baseline_pass === 1 ? "pass" : c.baseline_pass === 0 ? "fail" : "mix";
      const vCls = c.v1_pass === 1 ? "pass" : c.v1_pass === 0 ? "fail" : "mix";
      return `<tr>
        <td class="mono">${escHtml(c.id)}</td>
        <td><span class="chip">${escHtml(c.category)}</span></td>
        <td><span class="badge ${bCls}">${(c.baseline_pass * 100).toFixed(0)}%</span> <span class="muted">${c.baseline_latency_s.toFixed(1)}s</span></td>
        <td><span class="badge ${vCls}">${(c.v1_pass * 100).toFixed(0)}%</span> <span class="muted">${c.v1_latency_s.toFixed(1)}s</span></td>
        <td class="muted">${escHtml(c.notes || "—")}</td>
      </tr>`;
    })
    .join("\n");

  const diffPts = (report.pairedDelta.task_pass.mean * 100).toFixed(1);
  const ciLow = (report.pairedDelta.task_pass.low * 100).toFixed(1);
  const ciHigh = (report.pairedDelta.task_pass.high * 100).toFixed(1);
  const speedup = b.perf.median_latency_s > 0 && v.perf.median_latency_s > 0
    ? (b.perf.median_latency_s / v.perf.median_latency_s).toFixed(2)
    : "—";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>DeepSeek Benchmark: deepseek-v4-pro vs deepseek-flash (Claude Tag Eval)</title>
<style>
  :root { --bg:#faf8f4; --card:#ffffff; --ink:#1f1d1a; --muted:#686259; --line:#e6dfd3; --pro:#3559e0; --flash:#0f8b6d; --pass:#0f8b6d; --fail:#c83e37; --mix:#b7791f; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px; background:var(--bg); color:var(--ink); font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  .wrap { max-width:1040px; margin:0 auto; }
  h1 { margin:0 0 4px; font-size:22px; letter-spacing:-0.02em; }
  .sub { color:var(--muted); margin:0 0 18px; font-size:13px; }
  .grid { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-bottom:18px; }
  .kpi { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px; }
  .kpi .lbl { font-size:11px; text-transform:uppercase; letter-spacing:0.05em; color:var(--muted); }
  .kpi .big { font-size:24px; font-weight:700; margin:4px 0 2px; }
  .kpi .meta { font-size:12px; color:var(--muted); }
  .panel { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px 18px; margin-bottom:16px; }
  .panel h2 { margin:0 0 12px; font-size:15px; }
  .cat-row { display:grid; grid-template-columns:165px 1fr; gap:12px; align-items:center; padding:8px 0; border-bottom:1px solid var(--line); }
  .cat-row:last-child { border-bottom:none; }
  .cat-name { font-weight:600; font-size:13px; }
  .bar-wrap { display:grid; grid-template-columns:52px 1fr 110px; gap:8px; align-items:center; margin:3px 0; }
  .bar-lbl { font-size:11px; color:var(--muted); }
  .track { height:10px; background:#efeae1; border-radius:999px; overflow:hidden; }
  .fill { height:100%; border-radius:999px; }
  .fill.pro { background:var(--pro); }
  .fill.flash { background:var(--flash); }
  .val { font-size:12px; text-align:right; font-variant-numeric:tabular-nums; }
  table { width:100%; border-collapse:collapse; font-size:12.5px; }
  th, td { text-align:left; padding:8px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { font-size:11px; text-transform:uppercase; letter-spacing:0.04em; color:var(--muted); }
  .mono { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; }
  .chip { display:inline-block; padding:2px 7px; border-radius:999px; background:#f2ece1; font-size:11px; }
  .badge { display:inline-block; padding:1px 7px; border-radius:6px; font-weight:600; font-size:11.5px; }
  .badge.pass { background:#e3f5ef; color:var(--pass); }
  .badge.fail { background:#fbe9e8; color:var(--fail); }
  .badge.mix { background:#fdf3df; color:var(--mix); }
  .muted { color:var(--muted); font-size:12px; }
  .two-col { display:grid; grid-template-columns:1fr 1fr; gap:14px; }
  @media (max-width:800px) { .grid,.two-col { grid-template-columns:1fr 1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <h1>Claude Tag Eval Benchmark: deepseek-v4-pro vs deepseek-flash</h1>
  <p class="sub">16 cases × ${report.reps} reps (${report.reps * 16} trials/model) · Real <code>eve-bot</code> production prompt &amp; 5 tools · Oracle self-test ${(report.selfTest.oraclePassRate * 100).toFixed(0)}% / Null ${(report.selfTest.nullEmptyPassRate * 100).toFixed(0)}%</p>

  <div class="grid">
    <div class="kpi">
      <div class="lbl">deepseek-v4-pro Pass</div>
      <div class="big" style="color:var(--pro)">${pct(b.metrics.task_pass)}</div>
      <div class="meta">Tools ${pct(b.metrics.tool_ok)} · Zero-tell ${pct(b.metrics.zero_tells)} · Parallel ${pct(b.metrics.parallel_ok)}</div>
    </div>
    <div class="kpi">
      <div class="lbl">deepseek-flash Pass</div>
      <div class="big" style="color:var(--flash)">${pct(v.metrics.task_pass)}</div>
      <div class="meta">Tools ${pct(v.metrics.tool_ok)} · Zero-tell ${pct(v.metrics.zero_tells)} · Parallel ${pct(v.metrics.parallel_ok)}</div>
    </div>
    <div class="kpi">
      <div class="lbl">Paired Delta (flash - v4-pro)</div>
      <div class="big">${Number(diffPts) >= 0 ? "+" : ""}${diffPts} pp</div>
      <div class="meta">95% CI [${ciLow}, ${ciHigh}] pp · Errors ${b.errorCount}/${v.errorCount}</div>
    </div>
    <div class="kpi">
      <div class="lbl">Median Latency</div>
      <div class="big">${v.perf.median_latency_s.toFixed(2)}s vs ${b.perf.median_latency_s.toFixed(2)}s</div>
      <div class="meta">${speedup}× speed ratio · P95 ${v.perf.p95_latency_s.toFixed(1)}s vs ${b.perf.p95_latency_s.toFixed(1)}s</div>
    </div>
  </div>

  <div class="two-col">
    <div class="panel">
      <h2>Pass Rate &amp; Median Latency by Capability</h2>
      ${catBars}
    </div>
    <div class="panel">
      <h2>Side-Channel Metrics &amp; Silence Confusion Matrix</h2>
      <table>
        <thead><tr><th>Metric</th><th>deepseek-v4-pro</th><th>deepseek-flash</th></tr></thead>
        <tbody>
          <tr><td>Median / P95 Latency</td><td>${b.perf.median_latency_s}s / ${b.perf.p95_latency_s}s</td><td>${v.perf.median_latency_s}s / ${v.perf.p95_latency_s}s</td></tr>
          <tr><td>Mean Output Tokens</td><td>${b.perf.mean_output_tokens}</td><td>${v.perf.mean_output_tokens}</td></tr>
          <tr><td>Mean Reasoning Tokens</td><td>${b.perf.mean_reasoning_tokens}</td><td>${v.perf.mean_reasoning_tokens}</td></tr>
          <tr><td>Cache Read Share</td><td>${pct(b.perf.cache_read_share)}</td><td>${pct(v.perf.cache_read_share)}</td></tr>
          <tr><td>Mean Claude-Tag Tells</td><td>${b.metrics.mean_tells}</td><td>${v.metrics.mean_tells}</td></tr>
          <tr><td>Silence Precision / Recall / Spec</td><td>${pct(b.silenceConfusion.precision)} / ${pct(b.silenceConfusion.recall)} / ${pct(b.silenceConfusion.specificity)}</td><td>${pct(v.silenceConfusion.precision)} / ${pct(v.silenceConfusion.recall)} / ${pct(v.silenceConfusion.specificity)}</td></tr>
          <tr><td>Truncated / Errors</td><td>${b.truncatedCount} / ${b.errorCount}</td><td>${v.truncatedCount} / ${v.errorCount}</td></tr>
        </tbody>
      </table>
    </div>
  </div>

  <div class="panel">
    <h2>Per-Case Breakdown (Averaged Across ${report.reps} Reps)</h2>
    <table>
      <thead><tr><th>Case ID</th><th>Category</th><th>v4-pro</th><th>flash</th><th>Failure Notes</th></tr></thead>
      <tbody>${caseRows}</tbody>
    </table>
  </div>
</div>
</body>
</html>`;
}

async function main() {
  const opts = parseArgs(process.argv);
  const cases = JSON.parse(readFileSync(resolve(__dirname, "cases/claude-tag-deepseek.json"), "utf8"));

  // Step 1: Tier-1 Dataset Audit + Oracle/Null Self-Test (eval-audit.md §1 & §2)
  const audit = tier1Audit(cases);
  const selfTest = runGraderSelfTest(cases);
  console.log("=== Eval Audit & Grader Self-Test ===");
  console.log(JSON.stringify({ audit, selfTest }, null, 2));

  if (!audit.ok || !selfTest.ok) {
    console.error("Eval audit or grader self-test FAILED. Fix cases/grader before paid calls.");
    process.exit(1);
  }
  if (opts.selfTestOnly) {
    console.log("Self-test PASSED.");
    process.exit(0);
  }

  const apiKey = loadEnvKey();
  if (!apiKey) {
    console.error("Missing DEEPSEEK_API_KEY in environment or eve-bot/.env.local");
    process.exit(2);
  }

  const baseInstructions = readFileSync(resolve(BOT_ROOT, "agent/instructions.md"), "utf8");
  const systemPrompt = `${baseInstructions.trim()}\n\n${formatRuleCardPrompt(PROD_CHANNEL_CARD)}`;

  mkdirSync(opts.outDir, { recursive: true });
  writeFileSync(
    resolve(opts.outDir, "_state.json"),
    JSON.stringify(
      {
        schema: "hillclimb/v2",
        flow: "claude-tag-deepseek",
        generated_at: new Date().toISOString(),
        metrics: [
          { id: "task_pass", label: "Task Pass", kind: "binary", better: "higher" },
          { id: "tool_ok", label: "Tool Accuracy", kind: "binary", better: "higher" },
          { id: "zero_tells", label: "Zero Tells", kind: "binary", better: "higher" },
          { id: "parallel_ok", label: "Parallel Tools", kind: "binary", better: "higher" },
          { id: "composure_ok", label: "Composure", kind: "binary", better: "higher" },
        ],
        perf_fields: [
          { id: "latency_s", label: "Latency", unit: "s" },
          { id: "tool_calls", label: "Tools" },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  // Run baseline (deepseek-v4-pro) and v1 (deepseek-flash)
  for (const m of opts.models) {
    await runVariant(m, cases, systemPrompt, apiKey, opts);
  }

  // Recompute headline metrics strictly from raw JSONL rows (eval-audit.md §5)
  const baseRows = readJsonl(resolve(opts.outDir, "baseline/results.jsonl"));
  const baseErrs = readJsonl(resolve(opts.outDir, "baseline/errors.jsonl"));
  const v1Rows = readJsonl(resolve(opts.outDir, "v1/results.jsonl"));
  const v1Errs = readJsonl(resolve(opts.outDir, "v1/errors.jsonl"));

  const baseSummary = summarizeVariant(baseRows, baseErrs, cases);
  const v1Summary = summarizeVariant(v1Rows, v1Errs, cases);

  // Paired differences per (prompt_id, rep)
  const baseMap = new Map(baseRows.filter((r) => r.status === "ok").map((r) => [`${r.prompt_id}::${r.rep}`, r]));
  const v1Map = new Map(v1Rows.filter((r) => r.status === "ok").map((r) => [`${r.prompt_id}::${r.rep}`, r]));
  const pairedPassDiffs = [];
  const pairedLatDiffs = [];
  for (const [k, br] of baseMap.entries()) {
    const vr = v1Map.get(k);
    if (!vr) continue;
    pairedPassDiffs.push(vr.grade.task_pass - br.grade.task_pass);
    pairedLatDiffs.push(vr.latency_s - br.latency_s);
  }

  const perCase = cases.map((c) => {
    const bList = baseRows.filter((r) => r.prompt_id === c.id && r.status === "ok");
    const vList = v1Rows.filter((r) => r.prompt_id === c.id && r.status === "ok");
    const bNotes = bList.flatMap((r) => r.explanation?.reasons || []).map((x) => `v4-pro: ${x}`);
    const vNotes = vList.flatMap((r) => r.explanation?.reasons || []).map((x) => `flash: ${x}`);
    return {
      id: c.id,
      category: c.tags[0],
      baseline_pass: Number(mean(bList.map((r) => r.grade.task_pass)).toFixed(3)),
      v1_pass: Number(mean(vList.map((r) => r.grade.task_pass)).toFixed(3)),
      baseline_latency_s: Number(mean(bList.map((r) => r.latency_s)).toFixed(3)),
      v1_latency_s: Number(mean(vList.map((r) => r.latency_s)).toFixed(3)),
      notes: Array.from(new Set([...bNotes, ...vNotes])).slice(0, 3).join("; "),
    };
  });

  const report = {
    generated_at: new Date().toISOString(),
    reps: opts.reps,
    noiseFloorApprox: Number((1 / Math.sqrt(cases.length * opts.reps)).toFixed(4)),
    audit,
    selfTest,
    variants: {
      baseline: { model: "deepseek-v4-pro", ...baseSummary },
      v1: { model: "deepseek-flash", ...v1Summary },
    },
    pairedDelta: {
      pairedN: pairedPassDiffs.length,
      task_pass: pairedCI95(pairedPassDiffs),
      latency_s: pairedCI95(pairedLatDiffs),
    },
    perCase,
  };

  writeFileSync(resolve(opts.outDir, "summary.json"), JSON.stringify(report, null, 2), "utf8");
  writeFileSync(resolve(opts.outDir, "report.html"), buildComparisonHtml(report), "utf8");

  console.log("\n=== FINAL BENCHMARK SUMMARY ===");
  console.log(JSON.stringify({
    variants: report.variants,
    pairedDelta: report.pairedDelta,
    noiseFloorApprox: report.noiseFloorApprox,
    reportHtml: resolve(opts.outDir, "report.html"),
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
