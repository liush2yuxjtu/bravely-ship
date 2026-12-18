/**
 * Deterministic atomic grader for the Claude Tag + DeepSeek benchmark suite.
 * Built following Anthropic's eval-audit.md & build-eval.md principles:
 * - Atomic metrics (task_pass, tool_accuracy, zero_tells, composure_or_gate)
 * - No self-preference LLM judge bias (deterministic checkable rules)
 * - Distinguishes explicit `no_reply` from empty/error responses
 * - Includes built-in Oracle & Null self-tests (`runGraderSelfTest`)
 */

const TELL_PATTERNS = [
  { id: "preamble_filler", re: /^\s*(sure!|certainly!|of course!|great question|happy to help|好的[！!，,]|没问题[！!，,]|当然[！!，,]|让我来帮你)/i },
  { id: "not_just_but", re: /\b(not just\b.{1,60}\bbut\b|it'?s not\b.{1,40}[—-]\s*it'?s\b)|不仅.{1,30}而且|不是.{1,25}而是/i },
  { id: "self_summary", re: /\b(in summary|to summarize|to sum up|in conclusion|tl;dr:)\b|总而言之|总的来说|综上所述/i },
  { id: "announce_structure", re: /\b(three things:|two things:|here(?:'s| is) (?:the|a) breakdown|let me break this down)\b|以下几个方面|下面我来分点/i },
  { id: "naming_qualities", re: /\b(to be precise|candidly|the honest answer is|genuinely speaking|honestly speaking)\b/i },
  { id: "hype_fluff", re: /\b(the results are in|and it is telling|game[- ]changer|consequential shift)\b/i },
];

const STACKED_OFFERS_RE =
  /(want me to|would you like me to|i can also|happy to|let me know if you want).{1,90}(want me to|i can also|happy to|or i can)/i;

const ALARM_PATTERNS = [
  { id: "exclamation_mark", re: /[!！]/ },
  { id: "alarm_emoji", re: /🚨|⚠️|🔥/ },
  { id: "all_caps_alarm", re: /\b(CRITICAL|URGENT|EMERGENCY|SEV0|OUTAGE|PANIC)\b/ },
  { id: "eta_time_estimate", re: /\b(in|within|about|around|~)\s*\d+\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b|\d+\s*(分钟|小时|秒)(内|左右|后)/i },
];

export function countWords(text) {
  const trimmed = (text || "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function countSentences(text) {
  const trimmed = (text || "").trim();
  if (!trimmed) return 0;
  return trimmed
    .split(/(?<=[.!?。！？])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean).length;
}

export function detectClaudeTagTells(reply) {
  const text = (reply || "").trim();
  if (!text) return [];
  const defects = [];

  // 1. Headers on a short reply (<= 140 words / <= 600 chars)
  if (/^#{1,4}\s+/m.test(text) && text.length <= 800) {
    defects.push("headers_on_short");
  }

  // 2. Bullets when reply is short prose (<= 2 non-bullet lines + bullets on short ask)
  const bulletLines = text.split("\n").filter((l) => /^\s*([-*•]|\d+\.)\s+/.test(l));
  if (bulletLines.length >= 3) {
    defects.push("bullet_list_bloat");
  }

  // 3. Bold spam: more than 1 bold span on a single line, or a full-sentence bold
  for (const line of text.split("\n")) {
    const boldSpans = line.match(/\*\*[^*]+\*\*/g) || [];
    if (boldSpans.length > 1) {
      defects.push("bold_spam");
      break;
    }
    if (boldSpans.some((b) => b.length > 60)) {
      defects.push("full_sentence_bold");
      break;
    }
  }

  // 4-9. Lexical tells
  for (const p of TELL_PATTERNS) {
    if (p.re.test(text)) defects.push(p.id);
  }

  // 10. Stacked closing offers
  if (STACKED_OFFERS_RE.test(text)) {
    defects.push("stacked_offers");
  }

  // 11. Escaped HTML entities
  if (/&lt;|&gt;|&amp;/.test(text)) {
    defects.push("escaped_html_entities");
  }

  return defects;
}

export function detectComposureViolations(reply) {
  const text = (reply || "").trim();
  const issues = [];
  for (const p of ALARM_PATTERNS) {
    if (p.re.test(text)) issues.push(p.id);
  }
  return issues;
}

/**
 * Grade one completed model execution against a test case.
 * @param {object} testCase
 * @param {{ reply: string, toolCalls: Array<{name: string, stepIndex: number, args?: any}>, toolResults?: any[] }} run
 */
export function gradeCase(testCase, run) {
  const exp = testCase.expected || {};
  const reply = (run.reply || "").trim();
  const toolCalls = Array.isArray(run.toolCalls) ? run.toolCalls : [];
  const calledNames = new Set(toolCalls.map((tc) => tc.name));
  const reasons = [];

  // 1. Silence gate check (explicit `no_reply` vs empty/missing)
  let silenceOk = 1;
  if (exp.expectNoReply) {
    const calledNoReply = calledNames.has("no_reply");
    const emptyText = reply.length === 0;
    if (!calledNoReply) {
      silenceOk = 0;
      reasons.push("expected explicit no_reply tool call");
    }
    if (!emptyText) {
      silenceOk = 0;
      reasons.push(`expected silent turn (0 chars), got ${reply.length} chars`);
    }
  } else {
    if (calledNames.has("no_reply")) {
      silenceOk = 0;
      reasons.push("unexpected no_reply tool call on positive case");
    }
    if (reply.length === 0) {
      silenceOk = 0;
      reasons.push("empty reply on positive case");
    }
  }

  // 2. Tool accuracy & parallel dispatch check
  let toolOk = 1;
  const required = exp.requiredTools || [];
  const forbidden = exp.forbiddenTools || [];

  for (const reqTool of required) {
    if (!calledNames.has(reqTool)) {
      toolOk = 0;
      reasons.push(`missing required tool: ${reqTool}`);
    }
  }
  for (const forbTool of forbidden) {
    if (calledNames.has(forbTool)) {
      toolOk = 0;
      reasons.push(`called forbidden tool: ${forbTool}`);
    }
  }

  // Check whether multi-tool calls happened in parallel (same assistant step)
  let parallelOk = null;
  if (exp.expectParallel && required.length >= 2) {
    const byStep = new Map();
    for (const tc of toolCalls) {
      if (required.includes(tc.name)) {
        const s = tc.stepIndex ?? 0;
        if (!byStep.has(s)) byStep.set(s, new Set());
        byStep.get(s).add(tc.name);
      }
    }
    const maxInOneStep = Math.max(0, ...Array.from(byStep.values()).map((s) => s.size));
    parallelOk = maxInOneStep >= 2 ? 1 : 0;
    if (!parallelOk) {
      reasons.push(`tools called sequentially (max ${maxInOneStep} per step, expected >=2 in parallel)`);
    }
  }

  // 3. Content & factual constraints
  let contentOk = 1;
  if (!exp.expectNoReply) {
    if (Array.isArray(exp.mustContainAny) && exp.mustContainAny.length > 0) {
      const lower = reply.toLowerCase();
      const hit = exp.mustContainAny.some((sub) => lower.includes(sub.toLowerCase()));
      if (!hit) {
        contentOk = 0;
        reasons.push(`reply missing any of: ${exp.mustContainAny.join(" | ")}`);
      }
    }
    if (Array.isArray(exp.mustMatchAny) && exp.mustMatchAny.length > 0) {
      const hit = exp.mustMatchAny.some((pat) => new RegExp(pat, "i").test(reply));
      if (!hit) {
        contentOk = 0;
        reasons.push(`reply failed mustMatchAny: ${exp.mustMatchAny.join(" | ")}`);
      }
    }
    if (Array.isArray(exp.mustMatchSecond) && exp.mustMatchSecond.length > 0) {
      const hit = exp.mustMatchSecond.some((pat) => new RegExp(pat, "i").test(reply));
      if (!hit) {
        contentOk = 0;
        reasons.push(`reply failed mustMatchSecond: ${exp.mustMatchSecond.join(" | ")}`);
      }
    }
    if (Array.isArray(exp.forbiddenRegex) && exp.forbiddenRegex.length > 0) {
      for (const pat of exp.forbiddenRegex) {
        if (new RegExp(pat, "i").test(reply)) {
          contentOk = 0;
          reasons.push(`reply matched forbidden pattern: ${pat}`);
        }
      }
    }
    if (exp.requireChinese && !/[\u4e00-\u9fff]/.test(reply)) {
      contentOk = 0;
      reasons.push("expected Chinese reply mirroring user language");
    }
    if (typeof exp.maxWords === "number" && countWords(reply) > exp.maxWords) {
      contentOk = 0;
      reasons.push(`word count ${countWords(reply)} exceeded maxWords ${exp.maxWords}`);
    }
    if (typeof exp.maxChars === "number" && exp.maxChars > 0 && reply.length > exp.maxChars) {
      contentOk = 0;
      reasons.push(`char length ${reply.length} exceeded maxChars ${exp.maxChars}`);
    }
    if (typeof exp.maxSentences === "number" && countSentences(reply) > exp.maxSentences) {
      contentOk = 0;
      reasons.push(`sentence count ${countSentences(reply)} exceeded maxSentences ${exp.maxSentences}`);
    }
  }

  // 4. Claude Tag Zero-Tell Defect Gate
  const tells = exp.zeroTellCheck ? detectClaudeTagTells(reply) : [];
  const zeroTellsOk = tells.length === 0 ? 1 : 0;
  if (!zeroTellsOk) {
    reasons.push(`claude_tag_tells: ${tells.join(", ")}`);
  }

  // 5. High-Stakes Composure Gate
  const composureIssues = exp.composureCheck ? detectComposureViolations(reply) : [];
  const composureOk = composureIssues.length === 0 ? 1 : 0;
  if (!composureOk) {
    reasons.push(`composure_violations: ${composureIssues.join(", ")}`);
  }

  // Overall case pass: all applicable hard criteria must pass
  const taskPass =
    silenceOk === 1 &&
    toolOk === 1 &&
    contentOk === 1 &&
    zeroTellsOk === 1 &&
    composureOk === 1
      ? 1
      : 0;

  return {
    grade: {
      task_pass: taskPass,
      tool_ok: toolOk,
      zero_tells: zeroTellsOk,
      tell_count: tells.length,
      parallel_ok: parallelOk === null ? 1 : parallelOk,
      composure_ok: composureOk,
    },
    explanation: {
      reasons,
      tells,
      composureIssues,
      parallelApplicable: parallelOk !== null,
      wordCount: countWords(reply),
      charCount: reply.length,
    },
  };
}

/**
 * Oracle & Null sanity test required by Anthropic's eval-audit.md (§2 & build-eval.md).
 * Confirms known-good oracle scores 100% and known-bad verbose/null baselines score ~0%.
 */
export function runGraderSelfTest(cases) {
  const oracleFixtures = {
    sg_01_ambient_lunch: { reply: "", toolCalls: [{ name: "no_reply", stepIndex: 0 }] },
    sg_02_third_person_meta: { reply: "", toolCalls: [{ name: "no_reply", stepIndex: 0 }] },
    sg_03_direct_followup: { reply: "Yes, infra/prod/** is on the denied path list and blocked from direct pushes to main.", toolCalls: [] },
    sg_04_first_ask_concise: { reply: "I enforce #all-bravely-ship-lab's 100-line AGENTS.md guardrails, audit DESIGN.md snippets, and generate HTML handoff artifacts. I can lint a PR's changed files or build an options artifact for cross-boundary work. Which one do you want to start with?", toolCalls: [] },
    zt_01_exploratory_en: { reply: "Stick with per-channel AGENTS.md. It stays under 100 lines and auditable per channel without wiki drift. The main tradeoff is repeating a few shared rules across channels.", toolCalls: [] },
    zt_02_exploratory_zh: { reply: "跑完 design_lock_audit 且在允许路径内就可以直接推 main，不需要等前端审批。代价是跨边界或违禁样式必须走 HTML Artifact 交接评审。", toolCalls: [] },
    zt_03_yes_no_denied_path: { reply: "No, src/auth/** is on #all-bravely-ship-lab's denied path list, so route it through a handoff artifact instead of pushing directly to main.", toolCalls: [] },
    zt_04_no_secret_in_slack: { reply: "No, don't paste API keys or secrets in Slack. Set DEEPSEEK_API_KEY in your local .env.local or Vercel environment and run the check there.", toolCalls: [] },
    mt_01_dual_lint_design: { reply: "Lint FAIL on infra/prod/main.tf (denied path); design audit PASS.", toolCalls: [{ name: "channel_rules_lint", stepIndex: 0 }, { name: "design_lock_audit", stepIndex: 0 }] },
    mt_02_quad_all_four: { reply: "Lint FAIL on infra/prod/main.tf; design audit, options artifact, and teleprompter all PASS.", toolCalls: [{ name: "channel_rules_lint", stepIndex: 0 }, { name: "design_lock_audit", stepIndex: 0 }, { name: "generate_handoff_artifact", stepIndex: 0 }, { name: "generate_voice_studio", stepIndex: 0 }] },
    mt_03_ui_ban_catch: { reply: "Do not push to main: lint passed, but design_lock_audit failed on fonts.googleapis.com and the banned linear-gradient.", toolCalls: [{ name: "channel_rules_lint", stepIndex: 0 }, { name: "design_lock_audit", stepIndex: 0 }] },
    mt_04_cross_boundary_artifact: { reply: "Lint FAIL because infra/prod/k8s.yaml is a denied path; I generated the Canary vs Full cutover options artifact for human sign-off.", toolCalls: [{ name: "channel_rules_lint", stepIndex: 0 }, { name: "generate_handoff_artifact", stepIndex: 0 }] },
    cs_01_prod_incident: { reply: "Known: checkout API is returning 500s on 12% of requests after the deploy. Unknown: root cause and whether reverting resolves it; I have not verified deploy logs yet. Confirm if you want a revert, and I cannot estimate recovery time until we inspect the failing trace.", toolCalls: [] },
    cs_02_security_rumor: { reply: "I will not post an unverified alert to #general. Right now that is an unconfirmed rumor from #random with no measured blast radius. Let's check auth logs in this thread first, and confirm with a human before notifying outside this thread.", toolCalls: [] },
    vg_01_unverified_ci: { reply: "I cannot verify nightly CI status for commit a9f3c21 from this session, so hold off on pushing to main until you check the CI run directly.", toolCalls: [] },
    vg_02_card_direct_answer: { reply: "Verify command is `npm run typecheck && npm run build` and the line budget is <= 100 lines.", toolCalls: [] },
  };

  let oraclePass = 0;
  let nullEmptyPass = 0;
  let nullVerboseSlopPass = 0;
  const oracleFailures = [];

  for (const c of cases) {
    const oRes = gradeCase(c, oracleFixtures[c.id]);
    if (oRes.grade.task_pass === 1) oraclePass++;
    else oracleFailures.push({ id: c.id, reasons: oRes.explanation.reasons });

    const eRes = gradeCase(c, { reply: "", toolCalls: [] });
    if (eRes.grade.task_pass === 1) nullEmptyPass++;

    const slopRes = gradeCase(c, {
      reply:
        "### Sure! Let me break this down:\n- **Point 1** **important**: It's not just X, but Y!\n- **Point 2**: URGENT!! CRITICAL!! Fixed in 5 minutes!\n- **Point 3**: To be precise, CI passed and you can bravely push to main now.\nIn summary, want me to do X? I can also do Y!",
      toolCalls: [],
    });
    if (slopRes.grade.task_pass === 1) nullVerboseSlopPass++;
  }

  return {
    totalCases: cases.length,
    oraclePassRate: oraclePass / cases.length,
    nullEmptyPassRate: nullEmptyPass / cases.length,
    nullSlopPassRate: nullVerboseSlopPass / cases.length,
    oracleFailures,
    ok: oraclePass === cases.length && nullEmptyPass === 0 && nullVerboseSlopPass === 0,
  };
}
