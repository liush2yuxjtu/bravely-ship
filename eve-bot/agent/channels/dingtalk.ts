import { createHmac, timingSafeEqual } from "node:crypto";
import {
  defineChannel,
  GET,
  POST,
  type ChannelSendOptions,
} from "eve/channels";
import { skipChannelMessage } from "../lib/ambient/filter.js";
import {
  formatGoalContext,
  isChannelMuted,
  isThreadMuted,
  muteChannel,
  muteThread,
  unmuteChannel,
  unmuteThread,
  WATCHED_CHANNELS,
  type AmbientGoal,
} from "../lib/ambient/goals.js";
import { getChannelRuleCard } from "../lib/channel-registry.js";
import {
  extractArtifactFromToolOutput,
  extractTodoPlanFromToolOutput,
  renderDingTalkHelpCard,
  renderDingTalkModelCard,
  renderDingTalkProgressCard,
  renderDingTalkReplyCard,
  renderDingTalkRulesCard,
  renderDingTalkStatusCard,
  renderDingTalkTaskKickoffCard,
  type DingTalkRenderedCard,
} from "../lib/dingtalk-task-card.js";
import { getGitHubConfig } from "../lib/github-client.js";
import type { TodoPlanSnapshot } from "../lib/slack-task-card.js";

export type DingTalkChannelState = {
  conversationId: string | null;
  conversationType: "1" | "2" | null;
  conversationTitle: string | null;
  topicId: string | null;
  senderStaffId: string | null;
  senderNick: string | null;
  robotCode: string | null;
  sessionWebhook: string | null;
  sessionWebhookExpiredTime: number | null;
  corpId: string | null;
  activePlan?: TodoPlanSnapshot | null;
  planCardSentForTurnId?: string | null;
  lastArtifactUrl?: string | null;
  lastArtifactTitle?: string | null;
};

export interface DingTalkAtUser {
  dingtalkId?: string;
  staffId?: string;
}

export interface DingTalkRichTextPart {
  text?: string;
}

export interface DingTalkCallbackPayload {
  msgId?: string;
  msgtype?: string;
  text?: { content?: string };
  content?: { richText?: DingTalkRichTextPart[] };
  conversationId?: string;
  conversationType?: "1" | "2" | string;
  conversationTitle?: string;
  topicId?: string;
  threadId?: string;
  rootMsgId?: string;
  originalMsgId?: string;
  repliedMsg?: string | { content?: { text?: string } | string };
  senderId?: string;
  senderStaffId?: string;
  senderNick?: string;
  senderCorpId?: string;
  chatbotCorpId?: string;
  chatbotUserId?: string;
  isInAtList?: boolean;
  atUsers?: DingTalkAtUser[];
  robotCode?: string;
  sessionWebhook?: string;
  sessionWebhookExpiredTime?: number;
}

const INITIAL_STATE: DingTalkChannelState = {
  conversationId: null,
  conversationType: null,
  conversationTitle: null,
  topicId: null,
  senderStaffId: null,
  senderNick: null,
  robotCode: null,
  sessionWebhook: null,
  sessionWebhookExpiredTime: null,
  corpId: null,
  activePlan: null,
  planCardSentForTurnId: null,
  lastArtifactUrl: null,
  lastArtifactTitle: null,
};

const MAX_TIMESTAMP_DRIFT_MS = 60 * 60 * 1000;
const MAX_DINGTALK_MARKDOWN_CHARS = 12_000;
const DEFAULT_DINGTALK_API_BASE = "https://api.dingtalk.com";

const SUPPORTED_COMMANDS = [
  "!help",
  "!status",
  "!rules",
  "!mute",
  "!unmute",
  "!budget",
  "!model",
  "!stop",
  "!task",
  "/bravely",
  "/bravely task",
  "/new",
] as const;

const DINGTALK_UNMENTIONED_GUIDANCE =
  "This DingTalk group message did not @mention you. Apply Claude Tag restraint: " +
  "answer only if it directly follows up on your previous work or asks a factual question you already hold the verified answer to; " +
  "otherwise call `no_reply` silently without writing any text.";

export function isAllowedSessionWebhookUrl(webhookUrl: string): boolean {
  try {
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "dingtalk.com" || host.endsWith(".dingtalk.com");
  } catch {
    return false;
  }
}

export function resolveDingTalkApiBase(): string {
  const configured = process.env.DINGTALK_API_BASE?.trim();
  if (configured && configured.startsWith("https://")) {
    return configured.replace(/\/+$/, "");
  }
  return DEFAULT_DINGTALK_API_BASE;
}

export function getAllowedCorpIds(): Set<string> {
  const raw = process.env.DINGTALK_ALLOWED_CORP_IDS ?? "";
  return new Set(
    raw
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );
}

export function isAllowedCorpId(corpId: string | null | undefined): boolean {
  const allowed = getAllowedCorpIds();
  if (allowed.size === 0) return true;
  if (!corpId) return false;
  return allowed.has(corpId.trim());
}

function getSigningSecret(): string | null {
  const secret =
    process.env.DINGTALK_APP_SECRET ?? process.env.DINGTALK_CLIENT_SECRET ?? "";
  const trimmed = secret.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function verifyDingTalkSignature(
  timestampHeader: string | null,
  signHeader: string | null,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  if (!timestampHeader || !signHeader) return false;
  const timestamp = Number(timestampHeader);
  if (!Number.isFinite(timestamp)) return false;
  if (Math.abs(nowMs - timestamp) > MAX_TIMESTAMP_DRIFT_MS) return false;

  const stringToSign = `${timestampHeader}\n${secret}`;
  const expected = createHmac("sha256", secret)
    .update(stringToSign, "utf8")
    .digest("base64");

  if (safeStringEqual(expected, signHeader)) return true;
  try {
    return safeStringEqual(expected, decodeURIComponent(signHeader));
  } catch {
    return false;
  }
}

export function stripLeadingDingTalkMentions(rawText: string): string {
  return rawText
    .trim()
    .replace(/^(?:@[^\s@]+\s+)+/, "")
    .trim();
}

export function extractDingTalkMessageText(
  payload: DingTalkCallbackPayload,
): string {
  let raw = "";
  if (payload.msgtype === "text" && typeof payload.text?.content === "string") {
    raw = payload.text.content;
  } else if (
    payload.msgtype === "richText" &&
    Array.isArray(payload.content?.richText)
  ) {
    raw = payload.content.richText
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("");
  }
  return stripLeadingDingTalkMentions(raw);
}

export function extractDingTalkCommand(
  rawText: string,
): { cmd: string; arg: string } | null {
  const cleaned = stripLeadingDingTalkMentions(rawText);
  if (!cleaned) return null;
  if (cleaned === "/bravely") {
    return { cmd: "rules", arg: "" };
  }
  const bravelySub = cleaned.match(/^\/bravely\s+(task|artifact|plan)(?:\s+(.*))?$/i);
  if (bravelySub) {
    return {
      cmd: bravelySub[1].toLowerCase() === "artifact" ? "artifact" : "task",
      arg: (bravelySub[2] ?? "").trim(),
    };
  }
  if (cleaned === "/new") {
    return { cmd: "new", arg: "" };
  }
  const match = cleaned.match(/^!([a-z]+)(?:\s+(.*))?$/i);
  if (!match) return null;
  return { cmd: match[1].toLowerCase(), arg: (match[2] ?? "").trim() };
}

export function isBotAddressedInDingTalk(
  payload: DingTalkCallbackPayload,
): boolean {
  if (payload.conversationType === "1") return true;
  if (typeof payload.isInAtList === "boolean") {
    return payload.isInAtList;
  }
  if (
    Array.isArray(payload.atUsers) &&
    payload.atUsers.length > 0 &&
    typeof payload.chatbotUserId === "string" &&
    payload.chatbotUserId.length > 0
  ) {
    return payload.atUsers.some(
      (user) =>
        user.dingtalkId === payload.chatbotUserId ||
        user.staffId === payload.chatbotUserId,
    );
  }
  // Standard DingTalk China group robot callbacks are delivered only on @bot mentions.
  return true;
}

export function resolveDingTalkTopicKey(
  payload: DingTalkCallbackPayload,
): string | null {
  const candidate =
    payload.topicId ?? payload.threadId ?? payload.rootMsgId ?? null;
  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function resolveDingTalkSessionAddress(params: {
  conversationType: "1" | "2";
  conversationId: string;
  senderStaffId: string | null;
  topicId: string | null;
}): string {
  if (params.conversationType === "1") {
    return `dm:${params.senderStaffId ?? params.conversationId}`;
  }
  if (params.topicId) {
    return `group:${params.conversationId}:topic:${params.topicId}`;
  }
  return `group:${params.conversationId}`;
}

export function buildDingTalkAuthContext(
  state: DingTalkChannelState,
): ChannelSendOptions["auth"] {
  if (!state.senderStaffId) return null;
  const attributes: Record<string, string> = {};
  if (state.senderNick) attributes.name = state.senderNick;
  if (state.conversationId) attributes.conversation_id = state.conversationId;
  if (state.conversationType) {
    attributes.conversation_type = state.conversationType;
  }
  if (state.topicId) attributes.topic_id = state.topicId;

  return {
    authenticator: "dingtalk",
    principalType: "user",
    principalId: state.corpId
      ? `dingtalk:${state.corpId}:${state.senderStaffId}`
      : `dingtalk:${state.senderStaffId}`,
    issuer: state.corpId ?? "dingtalk-cn",
    subject: state.senderStaffId,
    attributes,
  };
}

function buildDingTalkAmbientGoal(
  conversationId: string,
  conversationTitle: string | null,
): AmbientGoal {
  const existing = WATCHED_CHANNELS[conversationId];
  if (existing) return existing;
  return {
    channelId: conversationId,
    channelName: conversationTitle ?? `dingtalk:${conversationId}`,
    wakeWhen:
      "Someone asks an unanswered engineering question about AGENTS.md guardrails, denied paths, shipping to main, " +
      "or asks for an HTML handoff artifact or PR review. " +
      "NOT social chat, lunch plans, announcements, third-person remarks about the bot, or messages aimed at another colleague.",
    engagement:
      "Answer directly from the channel guardrail card or tools in 1-3 plain sentences. If uncertain or already answered, call `no_reply`.",
  };
}

export function buildDingTalkCommandReply(
  command: { cmd: string; arg: string },
  state: DingTalkChannelState,
): string | null {
  const conversationId = state.conversationId ?? "default";
  const threadKey = state.topicId ?? "main";
  const card = getChannelRuleCard(conversationId);
  const gh = getGitHubConfig();
  const modelId = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
  const [pagesOwner, pagesRepo] = gh.artifactsRepo.split("/");
  const pagesBase =
    pagesOwner && pagesRepo
      ? `https://${pagesOwner}.github.io/${pagesRepo}/`
      : gh.artifactsRepo;

  if (command.cmd === "help") {
    return renderDingTalkHelpCard(modelId).text;
  }

  if (command.cmd === "status") {
    const muted = isThreadMuted(conversationId, threadKey);
    const scopeLabel =
      state.conversationType === "1"
        ? "单聊（免重复 @ 连续对话）"
        : state.topicId
          ? `群话题（topic=${state.topicId}）`
          : "群聊（钉钉平台要求每次触发需 @机器人，同群保持上下文连续）";
    return renderDingTalkStatusCard({
      card,
      modelId,
      apiBase: resolveDingTalkApiBase(),
      scopeLabel,
      muted,
      targetRepo: gh.targetRepo,
      artifactsBranch: gh.artifactsBranch,
      pagesBase,
    }).text;
  }

  if (command.cmd === "rules") {
    return renderDingTalkRulesCard(card).text;
  }

  if (command.cmd === "mute") {
    const scope = command.arg.toLowerCase();
    if (scope === "channel" || scope === "group") {
      muteChannel(conversationId);
      return "已静音本群非点名主动回复。随时 `@机器人` 或发送 `!unmute group` 恢复。";
    }
    muteThread(conversationId, threadKey);
    return "已静音当前会话非点名主动回复。随时 `@机器人` 或发送 `!unmute` 恢复。";
  }

  if (command.cmd === "unmute") {
    const scope = command.arg.toLowerCase();
    if (
      scope === "channel" ||
      scope === "group" ||
      isChannelMuted(conversationId)
    ) {
      unmuteChannel(conversationId);
    }
    unmuteThread(conversationId, threadKey);
    return "已恢复当前会话主动参与。";
  }

  if (command.cmd === "budget") {
    const maxIn = Number(
      process.env.MAX_WINDOW_INPUT_TOKENS ?? 200_000,
    ).toLocaleString();
    const maxOut = Number(
      process.env.MAX_WINDOW_OUTPUT_TOKENS ?? 25_000,
    ).toLocaleString();
    return `Session window cap: \`${maxIn}\` uncached input tokens or \`${maxOut}\` output tokens; idle timeout 7 days.`;
  }

  if (command.cmd === "model") {
    const maxIn = Number(
      process.env.MAX_WINDOW_INPUT_TOKENS ?? 200_000,
    ).toLocaleString();
    const maxOut = Number(
      process.env.MAX_WINDOW_OUTPUT_TOKENS ?? 25_000,
    ).toLocaleString();
    return renderDingTalkModelCard({
      modelId,
      baseUrl: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
      maxIn,
      maxOut,
    }).text;
  }

  return null;
}

function buildDingTalkPlatformContext(
  state: DingTalkChannelState,
  addressed: boolean,
): string[] {
  const surface =
    state.conversationType === "1"
      ? "DingTalk China direct message (continuous 1:1 thread)"
      : state.topicId
        ? `DingTalk China topic group "${state.conversationTitle ?? state.conversationId}" (topic ${state.topicId})`
        : `DingTalk China group "${state.conversationTitle ?? state.conversationId}"`;

  const lines = [
    `Active channel surface: ${surface}.`,
    "DingTalk UI parity: for multi-step tasks (2+ steps), call `update_todo` first and update step statuses so DingTalk renders a live progress card matching Slack. When producing a reviewable proposal, option comparison, or diff handoff, call `generate_handoff_artifact` with `publish: true` so DingTalk upgrades the reply into a clickable ActionCard button with the live `pagesUrl`.",
    "Format replies in clean Markdown suitable for DingTalk.",
    "Honesty rule: never claim a test, lint, build, or deployment check passed unless you ran it in this turn; label any unexecuted check explicitly as unverified.",
    "If the message is pure social chatter or not meant for you, call `no_reply` silently without writing any text.",
  ];

  if (!addressed) {
    lines.push(DINGTALK_UNMENTIONED_GUIDANCE);
    lines.push(
      formatGoalContext(
        buildDingTalkAmbientGoal(
          state.conversationId ?? "default",
          state.conversationTitle,
        ),
      ),
    );
  }

  return lines;
}

function deriveMarkdownTitle(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find((line) => line.length > 0);
  return (firstLine ?? "bravely-ship").slice(0, 40);
}

export function truncateDingTalkMarkdown(text: string): string {
  if (text.length <= MAX_DINGTALK_MARKDOWN_CHARS) return text;
  const suffix = "\n\n...(内容过长已截断，请打开上方 Artifact 链接或分段查看)";
  return text.slice(0, MAX_DINGTALK_MARKDOWN_CHARS - suffix.length) + suffix;
}

export async function isDingTalkWebhookResponseOk(
  response: Response,
): Promise<boolean> {
  if (!response.ok) return false;
  try {
    const raw = await response.text();
    if (!raw.trim()) return true;
    const parsed = JSON.parse(raw) as { errcode?: unknown };
    if (typeof parsed.errcode === "number" && parsed.errcode !== 0) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function postSessionWebhookCard(
  webhookUrl: string,
  card: DingTalkRenderedCard,
  state: DingTalkChannelState,
): Promise<boolean> {
  const safeText = truncateDingTalkMarkdown(card.text);
  const body: Record<string, unknown> =
    card.kind === "actionCard" && card.singleTitle && card.singleURL
      ? {
          msgtype: "actionCard",
          actionCard: {
            title: card.title,
            text: safeText,
            btnOrientation: "0",
            singleTitle: card.singleTitle,
            singleURL: card.singleURL,
          },
        }
      : {
          msgtype: "markdown",
          markdown: {
            title: card.title || deriveMarkdownTitle(safeText),
            text: safeText,
          },
        };

  if (
    card.kind === "markdown" &&
    state.conversationType === "2" &&
    state.senderStaffId
  ) {
    body.at = {
      atUserIds: [state.senderStaffId],
      isAtAll: false,
    };
  }

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return isDingTalkWebhookResponseOk(response);
}

async function fetchDingTalkAccessToken(
  apiBase: string,
): Promise<string | null> {
  const appKey = process.env.DINGTALK_CLIENT_ID ?? process.env.DINGTALK_APP_KEY;
  const appSecret = getSigningSecret();
  if (!appKey || !appSecret) return null;

  const response = await fetch(`${apiBase}/v1.0/oauth2/accessToken`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appKey, appSecret }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  const json = (await response.json()) as { accessToken?: string };
  return typeof json.accessToken === "string" ? json.accessToken : null;
}

export function buildDingTalkOpenApiPayload(card: DingTalkRenderedCard): {
  msgKey: "sampleMarkdown" | "sampleActionCard";
  msgParam: string;
} {
  const safeText = truncateDingTalkMarkdown(card.text);
  if (card.kind === "actionCard" && card.singleTitle && card.singleURL) {
    return {
      msgKey: "sampleActionCard",
      msgParam: JSON.stringify({
        title: card.title || deriveMarkdownTitle(safeText),
        text: safeText,
        singleTitle: card.singleTitle,
        singleURL: card.singleURL,
      }),
    };
  }
  return {
    msgKey: "sampleMarkdown",
    msgParam: JSON.stringify({
      title: card.title || deriveMarkdownTitle(safeText),
      text: safeText,
    }),
  };
}

async function sendDingTalkCard(
  card: DingTalkRenderedCard,
  state: DingTalkChannelState,
): Promise<void> {
  const now = Date.now();
  const webhookValid =
    typeof state.sessionWebhook === "string" &&
    isAllowedSessionWebhookUrl(state.sessionWebhook) &&
    (state.sessionWebhookExpiredTime === null ||
      state.sessionWebhookExpiredTime > now + 5_000);

  if (webhookValid && state.sessionWebhook) {
    const ok = await postSessionWebhookCard(state.sessionWebhook, card, state);
    if (ok) return;
  }

  // Fallback to DingTalk China OpenAPI if sessionWebhook expired or returned non-zero errcode
  const apiBase = resolveDingTalkApiBase();
  const accessToken = await fetchDingTalkAccessToken(apiBase);
  const robotCode = state.robotCode ?? process.env.DINGTALK_ROBOT_CODE ?? null;
  if (!accessToken || !robotCode) {
    console.error(
      "DingTalk reply failed: sessionWebhook unavailable and OpenAPI credentials missing.",
    );
    return;
  }

  const primary = buildDingTalkOpenApiPayload(card);
  const fallback =
    primary.msgKey === "sampleActionCard"
      ? buildDingTalkOpenApiPayload({
          kind: "markdown",
          title: card.title,
          text: card.singleURL
            ? `${card.text}\n\n[${card.singleTitle ?? "查看链接"}](${card.singleURL})`
            : card.text,
        })
      : null;

  const sendToOpenApi = async (payload: {
    msgKey: "sampleMarkdown" | "sampleActionCard";
    msgParam: string;
  }): Promise<boolean> => {
    if (state.conversationType === "1" && state.senderStaffId) {
      const res = await fetch(`${apiBase}/v1.0/robot/oToMessages/batchSend`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-acs-dingtalk-access-token": accessToken,
        },
        body: JSON.stringify({
          robotCode,
          userIds: [state.senderStaffId],
          msgKey: payload.msgKey,
          msgParam: payload.msgParam,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      return res.ok;
    }

    if (state.conversationType === "2" && state.conversationId) {
      const res = await fetch(`${apiBase}/v1.0/robot/groupMessages/send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-acs-dingtalk-access-token": accessToken,
        },
        body: JSON.stringify({
          robotCode,
          openConversationId: state.conversationId,
          msgKey: payload.msgKey,
          msgParam: payload.msgParam,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      return res.ok;
    }
    return false;
  };

  const sent = await sendToOpenApi(primary);
  if (!sent && fallback) {
    const fallbackSent = await sendToOpenApi(fallback);
    if (!fallbackSent) {
      console.error("DingTalk China OpenAPI fallback delivery failed.");
    }
  } else if (!sent) {
    console.error("DingTalk China OpenAPI delivery failed.");
  }
}

async function sendDingTalkReply(
  text: string,
  state: DingTalkChannelState,
): Promise<void> {
  await sendDingTalkCard(
    {
      kind: "markdown",
      title: deriveMarkdownTitle(text),
      text,
    },
    state,
  );
}

export default defineChannel<
  DingTalkChannelState,
  { state: DingTalkChannelState }
>({
  state: INITIAL_STATE,

  context(state) {
    return { state };
  },

  metadata(state) {
    return {
      platform: "dingtalk-cn",
      channelId: state.conversationId,
      conversationType: state.conversationType,
      conversationTitle: state.conversationTitle,
      topicId: state.topicId,
      corpId: state.corpId,
    };
  },

  audience({ state }) {
    if (state.conversationType === "1") return "private";
    return "unknown";
  },

  space({ state }) {
    if (!state.conversationId) return undefined;
    const isDirect = state.conversationType === "1";
    const workspaceId = state.corpId ? `dingtalk:${state.corpId}` : undefined;
    return {
      id: state.corpId
        ? `dingtalk:${state.corpId}:${state.conversationId}`
        : `dingtalk:${state.conversationId}`,
      type: isDirect ? "direct" : "shared",
      visibility: isDirect ? "private" : undefined,
      workspaceId,
    };
  },

  deliver(payload, channel) {
    const incoming = payload.state;
    if (incoming) {
      if (incoming.conversationId !== undefined)
        channel.state.conversationId = incoming.conversationId;
      if (incoming.conversationType !== undefined)
        channel.state.conversationType = incoming.conversationType;
      if (incoming.conversationTitle !== undefined)
        channel.state.conversationTitle = incoming.conversationTitle;
      if (incoming.topicId !== undefined)
        channel.state.topicId = incoming.topicId;
      if (incoming.senderStaffId !== undefined)
        channel.state.senderStaffId = incoming.senderStaffId;
      if (incoming.senderNick !== undefined)
        channel.state.senderNick = incoming.senderNick;
      if (incoming.robotCode !== undefined)
        channel.state.robotCode = incoming.robotCode;
      if (incoming.sessionWebhook !== undefined)
        channel.state.sessionWebhook = incoming.sessionWebhook;
      if (incoming.sessionWebhookExpiredTime !== undefined)
        channel.state.sessionWebhookExpiredTime =
          incoming.sessionWebhookExpiredTime;
      if (incoming.corpId !== undefined) channel.state.corpId = incoming.corpId;
    }
  },

  routes: [
    GET("/eve/v1/dingtalk", async () => {
      const secretConfigured = getSigningSecret() !== null;
      const openApiConfigured = Boolean(
        (process.env.DINGTALK_CLIENT_ID ?? process.env.DINGTALK_APP_KEY) &&
          secretConfigured,
      );
      return Response.json({
        ok: true,
        channel: "dingtalk",
        region: "china",
        mode: "http-callback",
        apiBase: resolveDingTalkApiBase(),
        signatureVerificationConfigured: secretConfigured,
        openApiFallbackConfigured: openApiConfigured,
        corpAllowlistConfigured: getAllowedCorpIds().size > 0,
        supportedCommands: SUPPORTED_COMMANDS,
      });
    }),

    POST("/eve/v1/dingtalk", async (request, { from, waitUntil }) => {
      const secret = getSigningSecret();
      const allowUnsignedLocal =
        process.env.DINGTALK_ALLOW_UNSIGNED_LOCAL === "true" &&
        process.env.NODE_ENV !== "production";

      if (secret) {
        const timestamp = request.headers.get("timestamp");
        const sign = request.headers.get("sign");
        if (!verifyDingTalkSignature(timestamp, sign, secret)) {
          return Response.json(
            { ok: false, error: "Invalid DingTalk callback signature." },
            { status: 401 },
          );
        }
      } else if (!allowUnsignedLocal) {
        return Response.json(
          {
            ok: false,
            error:
              "DINGTALK_APP_SECRET is not configured. Set it before enabling DingTalk HTTP callbacks.",
          },
          { status: 503 },
        );
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json(
          { ok: false, error: "Invalid JSON payload." },
          { status: 400 },
        );
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return Response.json(
          { ok: false, error: "Expected a DingTalk callback object." },
          { status: 400 },
        );
      }

      const payload = body as DingTalkCallbackPayload;
      const corpId = payload.senderCorpId ?? payload.chatbotCorpId ?? null;
      if (!isAllowedCorpId(corpId)) {
        return Response.json(
          {
            ok: false,
            error: "CorpId is not in DINGTALK_ALLOWED_CORP_IDS allowlist.",
          },
          { status: 403 },
        );
      }

      const text = extractDingTalkMessageText(payload);
      if (!text) {
        return Response.json({ msgtype: "empty" }, { status: 200 });
      }

      const conversationType: "1" | "2" =
        payload.conversationType === "1" ? "1" : "2";
      const conversationId =
        payload.conversationId ??
        payload.senderStaffId ??
        payload.senderId ??
        "default";
      const senderStaffId = payload.senderStaffId ?? payload.senderId ?? null;
      const topicId = resolveDingTalkTopicKey(payload);
      const addressed = isBotAddressedInDingTalk(payload);

      const nextState: DingTalkChannelState = {
        conversationId,
        conversationType,
        conversationTitle: payload.conversationTitle ?? null,
        topicId,
        senderStaffId,
        senderNick: payload.senderNick ?? null,
        robotCode: payload.robotCode ?? null,
        sessionWebhook: payload.sessionWebhook ?? null,
        sessionWebhookExpiredTime:
          typeof payload.sessionWebhookExpiredTime === "number"
            ? payload.sessionWebhookExpiredTime
            : null,
        corpId,
      };

      const address = resolveDingTalkSessionAddress({
        conversationType,
        conversationId,
        senderStaffId,
        topicId,
      });

      // 1. Addressed Slack-style bang/slash commands (`!help`, `!status`, `!rules`, `!mute`, `!unmute`, `!budget`, `!model`, `!stop`, `!task`, `/bravely`, `/bravely task`, `/new`)
      let taskOverridePrompt: string | null = null;
      if (addressed) {
        const command = extractDingTalkCommand(text);
        if (command) {
          if (command.cmd === "new") {
            await from(address).end({
              reason: "User requested /new in DingTalk",
            });
            waitUntil(
              sendDingTalkReply("已开启新会话上下文。", nextState),
            );
            return Response.json({ msgtype: "empty" }, { status: 200 });
          }

          if (command.cmd === "stop") {
            await from(address).cancel();
            waitUntil(
              sendDingTalkReply("已停止当前会话的运行。", nextState),
            );
            return Response.json({ msgtype: "empty" }, { status: 200 });
          }

          if (command.cmd === "task" || command.cmd === "artifact") {
            if (!command.arg) {
              waitUntil(
                sendDingTalkReply(
                  "用法：`/bravely task <任务目标>`（实时进度清单模式）或 `/bravely artifact <决策主题>`（生成可视化决策页）。",
                  nextState,
                ),
              );
              return Response.json({ msgtype: "empty" }, { status: 200 });
            }
            const card = getChannelRuleCard(conversationId);
            const modelId = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
            const mode =
              command.cmd === "artifact" ? "handoff_artifact" : "thread_plan";
            waitUntil(
              sendDingTalkCard(
                renderDingTalkTaskKickoffCard({
                  goal: command.arg,
                  mode,
                  channelName: card.channel,
                  modelId,
                }),
                nextState,
              ),
            );
            taskOverridePrompt =
              mode === "handoff_artifact"
                ? `${command.arg}\n\n[Execution mode: call update_todo with your steps first, then call generate_handoff_artifact with publish: true and share the live pagesUrl.]`
                : `${command.arg}\n\n[Execution mode: call update_todo first with your full ordered checklist and update step statuses as you work.]`;
          } else {
            const replyText = buildDingTalkCommandReply(command, nextState);
            if (replyText) {
              waitUntil(sendDingTalkReply(replyText, nextState));
              return Response.json({ msgtype: "empty" }, { status: 200 });
            }
          }
        }
      } else {
        // 2. Unmentioned group traffic (if delivered via topic/event relay): mute gate + ambient zero-noise filter
        const threadKey = topicId ?? "main";
        if (isThreadMuted(conversationId, threadKey)) {
          return Response.json({ msgtype: "empty" }, { status: 200 });
        }
        const goal = buildDingTalkAmbientGoal(
          conversationId,
          nextState.conversationTitle,
        );
        if (await skipChannelMessage(text, goal)) {
          return Response.json({ msgtype: "empty" }, { status: 200 });
        }
      }

      const quoteText =
        typeof payload.repliedMsg === "string"
          ? payload.repliedMsg.trim()
          : typeof payload.repliedMsg?.content === "string"
            ? payload.repliedMsg.content.trim()
            : typeof payload.repliedMsg?.content?.text === "string"
              ? payload.repliedMsg.content.text.trim()
              : "";

      const baseBody = taskOverridePrompt ?? text;
      const speakerText =
        conversationType === "2" && nextState.senderNick
          ? `${nextState.senderNick}: ${baseBody}`
          : baseBody;
      const promptText = quoteText
        ? `[Quoted message: ${quoteText}]\n${speakerText}`
        : speakerText;

      await from(address).send(promptText, {
        auth: buildDingTalkAuthContext(nextState),
        answerText: text,
        idempotencyKey: payload.msgId
          ? `dingtalk:${payload.msgId}`
          : undefined,
        turnPolicy: addressed
          ? { mode: "steer", principal: "retain" }
          : undefined,
        context: buildDingTalkPlatformContext(nextState, addressed),
        state: nextState,
      });

      return Response.json({ msgtype: "empty" }, { status: 200 });
    }),
  ],

  events: {
    async "turn.started"(_event, ctx) {
      ctx.channel.state.activePlan = null;
      ctx.channel.state.planCardSentForTurnId = null;
      ctx.channel.state.lastArtifactUrl = null;
      ctx.channel.state.lastArtifactTitle = null;
    },

    async "call.settled"(event, ctx) {
      if (event.data.outcome !== "completed") return;

      const plan = extractTodoPlanFromToolOutput(event.data.output);
      if (plan) {
        ctx.channel.state.activePlan = plan;
        const turnId = event.scope?.turnId ?? "active";
        const hasInFlightWork = plan.items.some(
          (item) => item.status === "in_progress" || item.status === "pending",
        );
        if (
          hasInFlightWork &&
          plan.items.length >= 2 &&
          ctx.channel.state.planCardSentForTurnId !== turnId
        ) {
          ctx.channel.state.planCardSentForTurnId = turnId;
          const card = getChannelRuleCard(ctx.channel.state.conversationId);
          const modelId = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
          await sendDingTalkCard(
            renderDingTalkProgressCard({
              plan,
              modelId,
              channelName: card.channel,
            }),
            ctx.channel.state,
          );
        }
        return;
      }

      const artifact = extractArtifactFromToolOutput(event.data.output);
      if (!artifact) return;
      ctx.channel.state.lastArtifactUrl = artifact.pagesUrl;
      if (artifact.title) {
        ctx.channel.state.lastArtifactTitle = artifact.title;
      }
    },

    async "content.completed"(event, ctx) {
      if (
        event.data.phase !== "reply" ||
        event.data.kind !== "text" ||
        typeof event.data.value !== "string"
      ) {
        return;
      }
      const reply = event.data.value.trim();
      if (!reply) return;
      const card = getChannelRuleCard(ctx.channel.state.conversationId);
      const modelId = process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
      const rendered = renderDingTalkReplyCard({
        replyText: reply,
        plan: ctx.channel.state.activePlan ?? null,
        artifactUrl: ctx.channel.state.lastArtifactUrl ?? null,
        artifactTitle: ctx.channel.state.lastArtifactTitle ?? null,
        modelId,
        channelName: card.channel,
      });
      await sendDingTalkCard(rendered, ctx.channel.state);
    },

    async "turn.settled"(event, ctx) {
      const hadError = event.data.outcome === "failed";
      const errMessage = event.data.error?.message;
      ctx.channel.state.activePlan = null;
      ctx.channel.state.planCardSentForTurnId = null;
      ctx.channel.state.lastArtifactUrl = null;
      ctx.channel.state.lastArtifactTitle = null;

      if (hadError && (!event.data.reply || event.data.reply.length === 0)) {
        await sendDingTalkReply(
          `⚠️ 本轮执行未能完成${errMessage ? `：${errMessage.slice(0, 160)}` : "，请稍后重试。"}`,
          ctx.channel.state,
        );
      }
    },
  },
});
