import assert from "node:assert/strict";
import test from "node:test";
import {
  BRAVELY_TASK_MODAL_CALLBACK_ID,
  buildTaskLauncherModal,
  parseTaskModalSubmission,
} from "../../../../agent/lib/slack-modals.ts";
import {
  renderTodoPlanSlackCard,
  todoItemToSlackTask,
} from "../../../../agent/lib/slack-task-card.ts";
import { renderVisualHandoffHtml } from "../../../../agent/lib/handoff-renderer.ts";
import {
  getChannelWatch,
  isTrustedAlertBotMessage,
  removeChannelWatch,
  setChannelWatch,
} from "../../../../agent/lib/ambient/goals.ts";
import {
  getCommitDiff,
  getPullRequestStatus,
  resolveCodeOwnerFromText,
} from "../../../../agent/lib/github-client.ts";

test("todoItemToSlackTask maps pending/in_progress details and complete/error outputs", () => {
  const running = todoItemToSlackTask({
    id: "run-tests",
    title: "Run sandbox tests",
    status: "in_progress",
    details: "Executing npm run typecheck",
  });
  assert.equal(running.task_id, "todo_run-tests");
  assert.equal(running.status, "in_progress");
  assert.ok(running.details);
  assert.equal(running.output, undefined);

  const done = todoItemToSlackTask({
    id: "lint-rules",
    title: "Lint AGENTS.md",
    status: "complete",
    details: "PASS (14/100 lines)",
  });
  assert.equal(done.status, "complete");
  assert.ok(done.output);
  assert.equal(done.details, undefined);
});

test("renderTodoPlanSlackCard renders single task_card and multi-step Slack plan blocks", () => {
  const single = renderTodoPlanSlackCard({
    turnId: "turn-1",
    plan: {
      title: "Quick audit",
      items: [{ id: "step-1", title: "Check guardrails", status: "in_progress" }],
      updatedAt: "2026-12-20T00:00:00Z",
    },
  });
  assert.ok(single);
  assert.equal(single.blocks.length, 1);
  assert.equal((single.blocks[0] as Record<string, unknown>).type, "task_card");

  const multi = renderTodoPlanSlackCard({
    turnId: "turn-2",
    plan: {
      title: "Release gate",
      items: [
        { id: "s1", title: "Audit rules", status: "complete", details: "PASS" },
        { id: "s2", title: "Build sandbox", status: "in_progress" },
      ],
      updatedAt: "2026-12-20T00:00:00Z",
    },
    nativeTasks: [
      { task_id: "bg_agent_1", title: "Subagent PR review", status: "in_progress" },
    ],
  });
  assert.ok(multi);
  const block = multi.blocks[0] as Record<string, unknown>;
  assert.equal(block.type, "plan");
  assert.equal(block.title, "Release gate · 1/2 done · as of 00:00 UTC");
  assert.equal((block.tasks as unknown[]).length, 3);
});

test("renderTodoPlanSlackCard collapses excess items to respect Slack 50-task plan limit", () => {
  const items = Array.from({ length: 55 }, (_, i) => ({
    id: `step-${i + 1}`,
    title: `Step ${i + 1}`,
    status: i < 40 ? ("complete" as const) : ("pending" as const),
  }));
  const card = renderTodoPlanSlackCard({
    turnId: "turn-large",
    plan: {
      title: "Large rollout",
      items,
      updatedAt: "2026-12-20T00:00:00Z",
    },
  });
  assert.ok(card);
  const block = card.blocks[0] as Record<string, unknown>;
  const tasks = block.tasks as Record<string, unknown>[];
  assert.equal(tasks.length, 50);
  assert.equal(tasks[0].task_id, "todo_earlier");
  assert.equal(tasks[0].status, "complete");
});

test("buildTaskLauncherModal and parseTaskModalSubmission validate inputs and preserve channel context", () => {
  const modal = buildTaskLauncherModal({
    channelId: "C0CTYC1DVCL",
    threadTs: "1734567890.123456",
    initialText: "Verify release gate",
  });
  assert.equal(modal.callback_id, BRAVELY_TASK_MODAL_CALLBACK_ID);

  const invalid = parseTaskModalSubmission({
    privateMetadata: modal.private_metadata as string,
    values: { task_goal: "   ", task_mode: "thread_plan", code_channel_name: "" },
  });
  assert.equal(invalid.ok, false);

  const valid = parseTaskModalSubmission({
    privateMetadata: modal.private_metadata as string,
    values: {
      task_goal: "Refactor auth guardrails and run full tests",
      task_mode: "code_channel",
      code_channel_name: "auth-gate",
    },
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.channelId, "C0CTYC1DVCL");
    assert.equal(valid.data.threadTs, "1734567890.123456");
    assert.equal(valid.data.mode, "code_channel");
    assert.equal(valid.data.codeChannelName, "auth-gate");
  }
});

test("renderVisualHandoffHtml removes Tweaks/dev clutter and keeps offline visual SVG canvas", () => {
  const html = renderVisualHandoffHtml({
    mode: "options",
    title: "How should we ship this release?",
    subtitle: "Pick the rollout speed and safety level.",
    recommendedId: "split",
    options: [
      {
        id: "split",
        label: "Ship UI First",
        risk: "low",
        summary: "Release the card update today while infra waits safely.",
        pros: ["Zero production risk", "Instant rollback"],
        cons: ["Two separate windows"],
      },
      {
        id: "bundle",
        label: "Hold Until Sign-Off",
        risk: "high",
        summary: "Wait for infra freeze to lift and ship together.",
        pros: ["Single release"],
        cons: ["Delays UI launch"],
      },
    ],
  });
  assert.ok(html.includes("Content-Security-Policy"));
  assert.ok(html.includes("heroFlowSvg"));
  assert.ok(!html.includes("Hide Tweaks"));
  assert.ok(!html.includes("data-pal=\"swiss\""));
});

test("dynamic watch_channel + trusted alert bots allow Sentry/Datadog while blocking self-loops", () => {
  setChannelWatch({
    channelId: "C_ALERTS",
    channelName: "#prod-alerts",
    wakeWhen: "Sentry or Datadog alerts",
    engagement: "Triage root cause calmly",
    allowAlertBots: true,
  });
  assert.ok(getChannelWatch("C_ALERTS"));
  assert.equal(
    isTrustedAlertBotMessage({
      channelId: "C_ALERTS",
      authorName: "Sentry",
      botId: "B_SENTRY",
      text: "New issue · NullPointerException · View in Sentry",
    }),
    true,
  );
  assert.equal(
    isTrustedAlertBotMessage({
      channelId: "C_ALERTS",
      authorName: "Datadog",
      botId: "B_DD",
      text: "checkout-api p99 latency 4812ms",
    }),
    true,
  );
  assert.equal(
    isTrustedAlertBotMessage({
      channelId: "C_ALERTS",
      authorName: "bravely-ship-eve",
      botId: "B_SELF",
      text: "Reproduced — fix ready",
    }),
    false,
  );
  removeChannelWatch("C_ALERTS");
});

test("resolveCodeOwnerFromText resolves matching CODEOWNERS entries for cc @owner routing", () => {
  const sample = `
# Global fallback
* @fullstack-team
services/checkout/** @marcus-nguyen
infra/prod/** @infra-leads
services/**/generated/*.ts @build-team # Generated sources
/release.txt @release-team
`;
  assert.deepEqual(
    resolveCodeOwnerFromText(sample, "services/checkout/applyPromo.ts"),
    ["@marcus-nguyen"],
  );
  assert.deepEqual(resolveCodeOwnerFromText(sample, "infra/prod/main.tf"), ["@infra-leads"]);
  assert.deepEqual(resolveCodeOwnerFromText(sample, "README.md"), ["@fullstack-team"]);
  assert.deepEqual(
    resolveCodeOwnerFromText(sample, "services/checkout/pricing/generated/rates.ts"),
    ["@build-team"],
  );
  assert.deepEqual(resolveCodeOwnerFromText(sample, "release.txt.bak"), ["@fullstack-team"]);
  assert.deepEqual(resolveCodeOwnerFromText(sample, "docs/release.txt"), ["@fullstack-team"]);
});

test("shared GitHub queries use only the configured repositories", async (t) => {
  const fixture = {
    GITHUB_TOKEN: "fixture",
    GITHUB_TARGET_REPO: "example/app",
    GITHUB_ARTIFACTS_REPO: "example/artifacts",
  };
  for (const [name, value] of Object.entries(fixture)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const mockFetch = t.mock.method(globalThis, "fetch", async () => Response.json([]));

  await assert.rejects(getCommitDiff("example/unconfigured"), /Repository is not configured/);
  await assert.rejects(getPullRequestStatus("example/unconfigured", 1), /Repository is not configured/);
  assert.equal(mockFetch.mock.callCount(), 0);

  assert.deepEqual(await getCommitDiff("example/APP"), { commits: [] });
  assert.deepEqual(await getCommitDiff("example/artifacts"), { commits: [] });
  assert.equal(mockFetch.mock.callCount(), 2);
});
