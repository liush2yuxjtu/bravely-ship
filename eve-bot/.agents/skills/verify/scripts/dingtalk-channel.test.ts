import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.endsWith(".js") && context.parentURL?.startsWith("file:")) {
        const candidateUrl = new URL(
          specifier.replace(/\.js$/, ".ts"),
          context.parentURL,
        );
        if (existsSync(fileURLToPath(candidateUrl))) {
          return nextResolve(candidateUrl.href, context);
        }
      }
      throw error;
    }
  },
});

const {
  default: dingtalk,
  buildDingTalkAuthContext,
  buildDingTalkCommandReply,
  buildDingTalkOpenApiPayload,
  extractDingTalkCommand,
  extractDingTalkMessageText,
  isAllowedCorpId,
  isAllowedSessionWebhookUrl,
  isBotAddressedInDingTalk,
  isDingTalkWebhookResponseOk,
  resolveDingTalkApiBase,
  resolveDingTalkSessionAddress,
  resolveDingTalkTopicKey,
  truncateDingTalkMarkdown,
  verifyDingTalkSignature,
} = await import("../../../../agent/channels/dingtalk.ts");

const {
  extractArtifactFromToolOutput,
  extractArtifactUrlFromText,
  extractTodoPlanFromToolOutput,
  renderDingTalkProgressCard,
  renderDingTalkReplyCard,
  renderDingTalkTaskKickoffCard,
} = await import("../../../../agent/lib/dingtalk-task-card.ts");

const { getChannelRuleCard } = await import(
  "../../../../agent/lib/channel-registry.ts"
);
const { isChannelMuted, isThreadMuted } = await import(
  "../../../../agent/lib/ambient/goals.ts"
);

test("verifyDingTalkSignature accepts valid raw and URL-encoded HMAC-SHA256 signatures", () => {
  const secret = "test-dingtalk-secret";
  const nowMs = 1_700_000_000_000;
  const timestamp = String(nowMs);
  const rawSign = createHmac("sha256", secret)
    .update(`${timestamp}\n${secret}`, "utf8")
    .digest("base64");

  assert.equal(verifyDingTalkSignature(timestamp, rawSign, secret, nowMs), true);
  assert.equal(
    verifyDingTalkSignature(
      timestamp,
      encodeURIComponent(rawSign),
      secret,
      nowMs,
    ),
    true,
  );
});

test("verifyDingTalkSignature rejects invalid signature or expired timestamp", () => {
  const secret = "test-dingtalk-secret";
  const nowMs = 1_700_000_000_000;
  const staleTimestamp = String(nowMs - 61 * 60 * 1000);
  const staleSign = createHmac("sha256", secret)
    .update(`${staleTimestamp}\n${secret}`, "utf8")
    .digest("base64");

  assert.equal(
    verifyDingTalkSignature(staleTimestamp, staleSign, secret, nowMs),
    false,
  );
  assert.equal(
    verifyDingTalkSignature(String(nowMs), "wrong-signature", secret, nowMs),
    false,
  );
  assert.equal(
    verifyDingTalkSignature("not-a-number", staleSign, secret, nowMs),
    false,
  );
});

test("signed DingTalk payloads must contain a JSON object", async (t) => {
  const secret = "fixture-dingtalk-secret";
  const previous = process.env.DINGTALK_APP_SECRET;
  process.env.DINGTALK_APP_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.DINGTALK_APP_SECRET;
    else process.env.DINGTALK_APP_SECRET = previous;
  });
  const callback = dingtalk.routes?.find(route =>
    route.transport === "http" && route.method === "POST" && route.path === "/eve/v1/dingtalk",
  );
  assert.ok(callback?.transport === "http");
  const timestamp = String(Date.now());
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}\n${secret}`)
    .digest("base64");
  const context = {
    from() { assert.fail("Invalid payload entered a session"); },
    waitUntil() { assert.fail("Invalid payload attempted delivery"); },
  } as unknown as Parameters<typeof callback.handler>[1];

  for (const body of ["null", "[]", "42", '"text"']) {
    const response = await callback.handler(new Request("http://127.0.0.1/eve/v1/dingtalk", {
      method: "POST",
      headers: { "content-type": "application/json", timestamp, sign: signature },
      body,
    }), context);
    assert.equal(response.status, 400);
  }
});

test("isAllowedSessionWebhookUrl restricts webhooks strictly to DingTalk China https hosts", () => {
  assert.equal(
    isAllowedSessionWebhookUrl(
      "https://oapi.dingtalk.com/robot/sendBySession?session=abc",
    ),
    true,
  );
  assert.equal(
    isAllowedSessionWebhookUrl(
      "https://oapi.dingtalk.io/robot/sendBySession?session=abc",
    ),
    false,
  );
  assert.equal(
    isAllowedSessionWebhookUrl(
      "http://oapi.dingtalk.com/robot/sendBySession?session=abc",
    ),
    false,
  );
  assert.equal(
    isAllowedSessionWebhookUrl("https://evil-dingtalk.com/robot/sendBySession"),
    false,
  );
  assert.equal(isAllowedSessionWebhookUrl("https://example.com/hook"), false);
});

test("resolveDingTalkApiBase defaults to China OpenAPI and respects explicit env override", () => {
  const previous = process.env.DINGTALK_API_BASE;
  try {
    delete process.env.DINGTALK_API_BASE;
    assert.equal(resolveDingTalkApiBase(), "https://api.dingtalk.com");

    process.env.DINGTALK_API_BASE = "https://api.dingtalk.com/";
    assert.equal(resolveDingTalkApiBase(), "https://api.dingtalk.com");
  } finally {
    if (previous === undefined) {
      delete process.env.DINGTALK_API_BASE;
    } else {
      process.env.DINGTALK_API_BASE = previous;
    }
  }
});

test("isAllowedCorpId enforces optional corp allowlist to protect other organizations", () => {
  const previous = process.env.DINGTALK_ALLOWED_CORP_IDS;
  try {
    delete process.env.DINGTALK_ALLOWED_CORP_IDS;
    assert.equal(isAllowedCorpId("any-corp"), true);

    process.env.DINGTALK_ALLOWED_CORP_IDS =
      "ding842b004c5155df0b5297841b16d6abbe";
    assert.equal(
      isAllowedCorpId("ding842b004c5155df0b5297841b16d6abbe"),
      true,
    );
    assert.equal(isAllowedCorpId("dingOtherCompany123"), false);
    assert.equal(isAllowedCorpId(null), false);
  } finally {
    if (previous === undefined) {
      delete process.env.DINGTALK_ALLOWED_CORP_IDS;
    } else {
      process.env.DINGTALK_ALLOWED_CORP_IDS = previous;
    }
  }
});

test("extractDingTalkMessageText and extractDingTalkCommand strip leading mentions and parse Slack-style commands", () => {
  assert.equal(
    extractDingTalkMessageText({
      msgtype: "text",
      text: { content: "  @bravely-ship !status  " },
    }),
    "!status",
  );
  assert.equal(
    extractDingTalkMessageText({
      msgtype: "richText",
      content: {
        richText: [{ text: "@机器人 " }, { text: "/bravely" }],
      },
    }),
    "/bravely",
  );

  assert.deepEqual(extractDingTalkCommand("@bravely-ship !mute group"), {
    cmd: "mute",
    arg: "group",
  });
  assert.deepEqual(extractDingTalkCommand("/bravely"), {
    cmd: "rules",
    arg: "",
  });
  assert.deepEqual(
    extractDingTalkCommand("@bravely-ship /bravely task 检查发布护栏"),
    {
      cmd: "task",
      arg: "检查发布护栏",
    },
  );
  assert.deepEqual(
    extractDingTalkCommand("/bravely artifact PR 48217 放行方案"),
    {
      cmd: "artifact",
      arg: "PR 48217 放行方案",
    },
  );
  assert.deepEqual(extractDingTalkCommand("!stop"), {
    cmd: "stop",
    arg: "",
  });
  assert.deepEqual(extractDingTalkCommand("/new"), {
    cmd: "new",
    arg: "",
  });
  assert.equal(extractDingTalkCommand("帮我审一下这个改动"), null);
});

test("isBotAddressedInDingTalk and session address support DM, group, and topic isolation", () => {
  assert.equal(
    isBotAddressedInDingTalk({ conversationType: "1", isInAtList: false }),
    true,
  );
  assert.equal(
    isBotAddressedInDingTalk({ conversationType: "2", isInAtList: true }),
    true,
  );
  assert.equal(
    isBotAddressedInDingTalk({ conversationType: "2", isInAtList: false }),
    false,
  );
  assert.equal(
    isBotAddressedInDingTalk({
      conversationType: "2",
      chatbotUserId: "bot-001",
      atUsers: [{ dingtalkId: "human-002" }],
    }),
    false,
  );
  assert.equal(
    isBotAddressedInDingTalk({
      conversationType: "2",
      chatbotUserId: "bot-001",
      atUsers: [{ dingtalkId: "bot-001" }],
    }),
    true,
  );

  assert.equal(
    resolveDingTalkTopicKey({ topicId: "topic-42" }),
    "topic-42",
  );
  assert.equal(
    resolveDingTalkSessionAddress({
      conversationType: "1",
      conversationId: "cid-1",
      senderStaffId: "staff-9",
      topicId: null,
    }),
    "dm:staff-9",
  );
  assert.equal(
    resolveDingTalkSessionAddress({
      conversationType: "2",
      conversationId: "cid-grp",
      senderStaffId: "staff-9",
      topicId: null,
    }),
    "group:cid-grp",
  );
  assert.equal(
    resolveDingTalkSessionAddress({
      conversationType: "2",
      conversationId: "cid-grp",
      senderStaffId: "staff-9",
      topicId: "topic-42",
    }),
    "group:cid-grp:topic:topic-42",
  );
});

test("buildDingTalkCommandReply covers help, status, rules, mute/unmute, budget, model and channel registry binding", () => {
  const prevIds = process.env.DINGTALK_BRAVELY_SHIP_CONVERSATION_IDS;
  try {
    process.env.DINGTALK_BRAVELY_SHIP_CONVERSATION_IDS = "cid-lab-group";
    const card = getChannelRuleCard("cid-lab-group");
    assert.equal(card.channel, "#bravely-ship-lab-dingtalk");
    assert.equal(card.channelId, "cid-lab-group");

    const state = {
      conversationId: "cid-lab-group",
      conversationType: "2" as const,
      conversationTitle: "bravely-ship-lab",
      topicId: null,
      senderStaffId: "staff-1",
      senderNick: "Shiyu",
      robotCode: "ding-robot",
      sessionWebhook: "https://oapi.dingtalk.com/robot/sendBySession?session=1",
      sessionWebhookExpiredTime: Date.now() + 60_000,
      corpId: "ding842b004c5155df0b5297841b16d6abbe",
    };

    const help = buildDingTalkCommandReply({ cmd: "help", arg: "" }, state);
    assert.ok(help && help.includes("!status") && help.includes("/bravely"));

    const status = buildDingTalkCommandReply({ cmd: "status", arg: "" }, state);
    assert.ok(
      status &&
        status.includes("https://api.dingtalk.com") &&
        status.includes("#bravely-ship-lab-dingtalk") &&
        status.includes("github.io"),
    );

    const rules = buildDingTalkCommandReply({ cmd: "rules", arg: "" }, state);
    assert.ok(
      rules &&
        rules.includes("eve-bot/agent/**") &&
        rules.includes("infra/prod/**"),
    );

    const mute = buildDingTalkCommandReply({ cmd: "mute", arg: "group" }, state);
    assert.ok(mute && isChannelMuted("cid-lab-group"));
    assert.equal(isThreadMuted("cid-lab-group", "main"), true);

    const unmute = buildDingTalkCommandReply(
      { cmd: "unmute", arg: "group" },
      state,
    );
    assert.ok(unmute && !isChannelMuted("cid-lab-group"));
    assert.equal(isThreadMuted("cid-lab-group", "main"), false);

    const budget = buildDingTalkCommandReply({ cmd: "budget", arg: "" }, state);
    assert.ok(budget && budget.includes("uncached input tokens"));

    const model = buildDingTalkCommandReply({ cmd: "model", arg: "" }, state);
    assert.ok(model && model.includes("DEEPSEEK_MODEL"));

    const auth = buildDingTalkAuthContext(state);
    assert.equal(
      auth?.principalId,
      "dingtalk:ding842b004c5155df0b5297841b16d6abbe:staff-1",
    );
  } finally {
    if (prevIds === undefined) {
      delete process.env.DINGTALK_BRAVELY_SHIP_CONVERSATION_IDS;
    } else {
      process.env.DINGTALK_BRAVELY_SHIP_CONVERSATION_IDS = prevIds;
    }
  }
});

test("isDingTalkWebhookResponseOk detects DingTalk HTTP 200 with non-zero errcode and truncates huge markdown", async () => {
  const okRes = new Response(JSON.stringify({ errcode: 0, errmsg: "ok" }), {
    status: 200,
  });
  assert.equal(await isDingTalkWebhookResponseOk(okRes), true);

  const errRes = new Response(
    JSON.stringify({ errcode: 310000, errmsg: "keywords not in content" }),
    { status: 200 },
  );
  assert.equal(await isDingTalkWebhookResponseOk(errRes), false);

  const longText = "a".repeat(15_000);
  const truncated = truncateDingTalkMarkdown(longText);
  assert.ok(truncated.length <= 12_000);
  assert.ok(truncated.includes("Artifact"));
});

test("Slack-parity DeepSeek DingTalk UI renders progress cards, unified reply + ActionCard CTA buttons, and kickoff cards", () => {
  const plan = {
    title: "PR #48217 上线把关",
    updatedAt: "2026-12-21T04:00:00Z",
    items: [
      {
        id: "check-rules",
        title: "检查频道发布规则",
        status: "complete" as const,
        details: "FAIL: infra/prod/main.tf 命中禁止路径",
      },
      {
        id: "build-artifact",
        title: "生成全中文可视化决策页",
        status: "in_progress" as const,
      },
      {
        id: "reply-link",
        title: "回复可点击链接",
        status: "pending" as const,
      },
    ],
  };

  const extractedPlan = extractTodoPlanFromToolOutput({
    status: "PASS",
    title: plan.title,
    summary: { total: 3, complete: 1, inProgress: 1, pending: 1, error: 0 },
    items: plan.items,
  });
  assert.ok(extractedPlan);
  assert.equal(extractedPlan.title, plan.title);
  assert.equal(extractedPlan.items.length, 3);
  assert.equal(extractTodoPlanFromToolOutput({ status: "PASS" }), null);

  const progress = renderDingTalkProgressCard({
    plan: extractedPlan,
    modelId: "deepseek-flash",
    channelName: "#bravely-ship-lab-dingtalk",
  });
  assert.equal(progress.kind, "markdown");
  assert.ok(progress.text.includes("1/3 done"));
  assert.ok(progress.text.includes("deepseek-flash"));
  assert.ok(progress.text.includes("✅"));
  assert.ok(progress.text.includes("🔄"));

  const artifactUrl =
    "https://liush2yuxjtu.github.io/bravely-ship/artifacts/pr-48217-rollout/";
  assert.equal(
    extractArtifactUrlFromText(`全中文决策页已发布：${artifactUrl}`),
    artifactUrl,
  );
  assert.deepEqual(
    extractArtifactFromToolOutput({
      status: "PASS",
      pagesUrl: artifactUrl,
      title: "PR #48217 放行分流方案",
    }),
    { pagesUrl: artifactUrl, title: "PR #48217 放行分流方案" },
  );

  const completedPlan = {
    ...plan,
    items: plan.items.map((item) => ({ ...item, status: "complete" as const })),
  };
  const replyCard = renderDingTalkReplyCard({
    replyText: `已拦截 infra/prod/main.tf，决策页：${artifactUrl}`,
    plan: completedPlan,
    artifactUrl,
    artifactTitle: "PR #48217 放行分流方案",
    modelId: "deepseek-flash",
    channelName: "#bravely-ship-lab-dingtalk",
  });
  assert.equal(replyCard.kind, "actionCard");
  assert.equal(replyCard.singleURL, artifactUrl);
  assert.equal(replyCard.singleTitle, "打开可视化决策页 ↗");
  assert.ok(replyCard.text.includes("3/3 done"));
  assert.ok(replyCard.text.includes("deepseek/deepseek-flash"));

  const openApiPayload = buildDingTalkOpenApiPayload(replyCard);
  assert.equal(openApiPayload.msgKey, "sampleActionCard");
  const parsedParam = JSON.parse(openApiPayload.msgParam) as Record<
    string,
    string
  >;
  assert.equal(parsedParam.singleURL, artifactUrl);
  assert.equal(parsedParam.singleTitle, "打开可视化决策页 ↗");

  const kickoff = renderDingTalkTaskKickoffCard({
    goal: "审计 PR #48217 放行边界",
    mode: "handoff_artifact",
    channelName: "#bravely-ship-lab-dingtalk",
    modelId: "deepseek-flash",
  });
  assert.equal(kickoff.kind, "markdown");
  assert.ok(kickoff.text.includes("可视化放行决策页模式"));
  assert.ok(kickoff.text.includes("deepseek/deepseek-flash"));
});
