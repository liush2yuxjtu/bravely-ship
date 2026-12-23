import type { ChannelRuleCard } from "./channel-registry.js";
import type { TodoItem, TodoPlanSnapshot } from "./slack-task-card.js";

export interface DingTalkRenderedCard {
  kind: "markdown" | "actionCard";
  title: string;
  text: string;
  singleTitle?: string;
  singleURL?: string;
}

const MAX_DINGTALK_PLAN_ROWS = 12;

function cleanSingleLine(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function statusEmoji(status: TodoItem["status"]): string {
  if (status === "complete") return "✅";
  if (status === "in_progress") return "🔄";
  if (status === "error") return "❌";
  return "⏳";
}

function buildProgressBar(done: number, total: number): string {
  if (total <= 0) return "";
  const slots = 8;
  const filled = Math.max(0, Math.min(slots, Math.round((done / total) * slots)));
  const pct = Math.round((done / total) * 100);
  return `${"█".repeat(filled)}${"░".repeat(slots - filled)} ${pct}%`;
}

const VALID_TODO_STATUSES = new Set<TodoItem["status"]>([
  "pending",
  "in_progress",
  "complete",
  "error",
]);

export function isTodoPlanSnapshot(value: unknown): value is TodoPlanSnapshot {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.title !== "string" || !Array.isArray(obj.items)) return false;
  return obj.items.every(
    (item) =>
      item &&
      typeof item === "object" &&
      typeof (item as Record<string, unknown>).id === "string" &&
      typeof (item as Record<string, unknown>).title === "string" &&
      VALID_TODO_STATUSES.has(
        (item as Record<string, unknown>).status as TodoItem["status"],
      ),
  );
}

export function extractTodoPlanFromToolOutput(
  output: unknown,
): TodoPlanSnapshot | null {
  if (!isTodoPlanSnapshot(output) || output.items.length === 0) return null;
  const obj = output as unknown as Record<string, unknown>;
  return {
    title: output.title,
    updatedAt:
      typeof obj.updatedAt === "string"
        ? obj.updatedAt
        : new Date().toISOString(),
    items: output.items.map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      ...(typeof item.details === "string" ? { details: item.details } : {}),
    })),
  };
}

export function extractArtifactUrlFromText(text: string): string | null {
  const match = text.match(
    /https:\/\/[a-z0-9-]+\.github\.io\/[a-z0-9._-]+\/artifacts\/[a-z0-9._-]+\/?/i,
  );
  if (!match) return null;
  return match[0].replace(/[),.;]+$/, "");
}

export function extractArtifactFromToolOutput(
  output: unknown,
): { pagesUrl: string; title?: string } | null {
  if (!output || typeof output !== "object") return null;
  const obj = output as Record<string, unknown>;
  const pagesUrl =
    typeof obj.pagesUrl === "string" && obj.pagesUrl.startsWith("https://")
      ? obj.pagesUrl
      : null;
  if (!pagesUrl) return null;
  const title = typeof obj.title === "string" ? obj.title : undefined;
  return { pagesUrl, ...(title ? { title } : {}) };
}

function renderPlanLines(plan: TodoPlanSnapshot): {
  headerIcon: string;
  doneCount: number;
  totalCount: number;
  lines: string[];
} {
  const totalCount = plan.items.length;
  const doneCount = plan.items.filter((item) => item.status === "complete").length;
  const errorCount = plan.items.filter((item) => item.status === "error").length;
  const headerIcon =
    errorCount > 0 ? "⚠️" : doneCount === totalCount && totalCount > 0 ? "✅" : "⏳";

  let visibleItems = plan.items;
  const lines: string[] = [];
  if (visibleItems.length > MAX_DINGTALK_PLAN_ROWS) {
    const excess = visibleItems.length - (MAX_DINGTALK_PLAN_ROWS - 1);
    const earlierHasErr = visibleItems
      .slice(0, excess)
      .some((item) => item.status === "error");
    lines.push(`- ${earlierHasErr ? "❌" : "✅"} 已折叠更早的 ${excess} 个步骤`);
    visibleItems = visibleItems.slice(excess);
  }

  for (const item of visibleItems) {
    const detail = item.details?.trim()
      ? ` — ${cleanSingleLine(item.details, 100)}`
      : "";
    lines.push(`- ${statusEmoji(item.status)} **${cleanSingleLine(item.title, 80)}**${detail}`);
  }

  return { headerIcon, doneCount, totalCount, lines };
}

/**
 * Renders an in-flight live DeepSeek Todo Plan progress card for DingTalk,
 * mirroring Slack's native `plan` / `task_card` block UI.
 */
export function renderDingTalkProgressCard(input: {
  plan: TodoPlanSnapshot;
  modelId: string;
  channelName: string;
}): DingTalkRenderedCard {
  const { headerIcon, doneCount, totalCount, lines } = renderPlanLines(input.plan);
  const title = cleanSingleLine(`${input.plan.title} · ${doneCount}/${totalCount}`, 40);
  const bar = buildProgressBar(doneCount, totalCount);

  const text = [
    `#### ${headerIcon} ${cleanSingleLine(input.plan.title, 72)} · ${doneCount}/${totalCount} done`,
    `> \`${bar}\` · DeepSeek \`${input.modelId}\` 正在推进`,
    "",
    ...lines,
    "",
    `> 频道护栏：\`${input.channelName}\` · 发送 \`!stop\` 可随时中止`,
  ].join("\n");

  return {
    kind: "markdown",
    title,
    text,
  };
}

/**
 * Renders the unified Slack-parity final DeepSeek reply card for DingTalk:
 * - Prepends completed Todo checklist block when `update_todo` ran in this turn
 * - Includes clean DeepSeek answer prose
 * - Automatically upgrades to a clickable DingTalk ActionCard when an HTML Artifact URL is present
 */
export function renderDingTalkReplyCard(input: {
  replyText: string;
  plan?: TodoPlanSnapshot | null;
  artifactUrl?: string | null;
  artifactTitle?: string | null;
  modelId: string;
  channelName: string;
}): DingTalkRenderedCard {
  const trimmedReply = input.replyText.trim();
  const resolvedArtifactUrl =
    input.artifactUrl ?? extractArtifactUrlFromText(trimmedReply);
  const sections: string[] = [];

  if (input.plan && input.plan.items.length > 0) {
    const { headerIcon, doneCount, totalCount, lines } = renderPlanLines(input.plan);
    sections.push(
      [
        `#### ${headerIcon} ${cleanSingleLine(input.plan.title, 72)} · ${doneCount}/${totalCount} done`,
        ...lines,
      ].join("\n"),
    );
    sections.push("---");
  }

  sections.push(trimmedReply);

  if (input.plan || resolvedArtifactUrl) {
    sections.push(
      `\n> 🤖 DeepSeek (\`deepseek/${input.modelId}\` · reasoning \`high\`) · \`${input.channelName}\``,
    );
  }

  const fullText = sections.join("\n\n");
  const titleBase = input.artifactTitle
    ? input.artifactTitle
    : input.plan
      ? `${input.plan.title} · 完成`
      : trimmedReply
          .split(/\r?\n/)
          .map((line) => line.replace(/^#+\s*/, "").trim())
          .find((line) => line.length > 0) ?? "BravelyShipEve";
  const title = cleanSingleLine(titleBase, 40);

  if (resolvedArtifactUrl) {
    return {
      kind: "actionCard",
      title,
      text: fullText,
      singleTitle: "打开可视化决策页 ↗",
      singleURL: resolvedArtifactUrl,
    };
  }

  return {
    kind: "markdown",
    title,
    text: fullText,
  };
}

export function renderDingTalkTaskKickoffCard(input: {
  goal: string;
  mode: "thread_plan" | "handoff_artifact";
  channelName: string;
  modelId: string;
}): DingTalkRenderedCard {
  const modeLabel =
    input.mode === "handoff_artifact"
      ? "可视化放行决策页模式"
      : "DeepSeek 实时进度清单模式";
  const text = [
    `#### 🚀 已启动任务 · ${modeLabel}`,
    `> ${cleanSingleLine(input.goal, 220)}`,
    "",
    `- **模型**：\`deepseek/${input.modelId}\`（reasoning \`high\`）`,
    `- **频道护栏**：\`${input.channelName}\``,
    `- **控制**：随时发送 \`!stop\` 中止或直接补充约束`,
  ].join("\n");

  return {
    kind: "markdown",
    title: "已启动 DeepSeek 任务",
    text,
  };
}

export function renderDingTalkStatusCard(input: {
  card: ChannelRuleCard;
  modelId: string;
  apiBase: string;
  scopeLabel: string;
  muted: boolean;
  targetRepo: string;
  artifactsBranch: string;
  pagesBase: string;
}): DingTalkRenderedCard {
  const text = [
    `#### 🛸 BravelyShipEve · 运行状态（${input.card.channel}）`,
    `- **DeepSeek 模型**：\`deepseek/${input.modelId}\`（reasoning \`high\` · 1M 上下文）`,
    `- **频道护栏卡**：\`${input.card.channel}\`（Owner \`${input.card.owner}\` · \`<= ${input.card.maxLines} lines\`）`,
    `- **平台与模式**：DingTalk China (\`${input.apiBase}\`) · ${input.scopeLabel}`,
    `- **记忆与静音**：Vercel Blob (\`channel\`) · ${input.muted ? "已静音" : "活跃"}`,
    `- **目标仓库**：\`${input.targetRepo}\``,
    `- **可视化产物站（\`${input.artifactsBranch}\`）**：${input.pagesBase}`,
  ].join("\n");

  return {
    kind: "markdown",
    title: `状态 · ${input.card.channel}`,
    text,
  };
}

export function renderDingTalkModelCard(input: {
  modelId: string;
  baseUrl: string;
  maxIn: string;
  maxOut: string;
}): DingTalkRenderedCard {
  const text = [
    "#### 🧠 DeepSeek 模型面板",
    `- **当前模型**：\`deepseek/${input.modelId}\``,
    "- **推理档位**：`high`（支持实时 `update_todo` 进度清单与可视化决策页）",
    "- **上下文窗口**：`1,000,000` tokens",
    `- **会话预算**：\`${input.maxIn}\` uncached input / \`${input.maxOut}\` output tokens（空闲 7 天过期）`,
    `- **API 端点**：\`${input.baseUrl}\``,
    "- **可选模型**：`deepseek-flash`（快速响应）/ `deepseek-v4-pro`（深度推演）/ `deepseek-reasoner`",
    "> 通过 Vercel 环境变量 `DEEPSEEK_MODEL` 切换并重新部署生效。",
  ].join("\n");

  return {
    kind: "markdown",
    title: `DeepSeek · ${input.modelId}`,
    text,
  };
}

export function renderDingTalkRulesCard(card: ChannelRuleCard): DingTalkRenderedCard {
  const text = [
    `#### 🛡️ bravely-ship 护栏规则卡（${card.channel}）`,
    `- **Owner**：\`${card.owner}\` · **预算**：\`<= ${card.maxLines} lines\``,
    `- **允许路径**：${card.allowPaths.map((p) => `\`${p}\``).join(", ")}`,
    `- **禁止直推路径**：${card.denyPaths.map((p) => `\`${p}\``).join(", ")}`,
    `- **验收命令**：\`${card.verifyCmd}\``,
    ...card.hardRules.map((rule) => `- **硬规则**：${rule}`),
    "",
    "> 使用 `/bravely task <目标>` 启动实时进度任务，或发送 `!help` 查看全部指令。",
  ].join("\n");

  return {
    kind: "markdown",
    title: `护栏规则 · ${card.channel}`,
    text,
  };
}

export function renderDingTalkHelpCard(modelId: string): DingTalkRenderedCard {
  const text = [
    `#### 🧭 BravelyShipEve 指令面板（DeepSeek \`${modelId}\`）`,
    "群聊请先 `@BravelyShipEve`，单聊可直接发送：",
    "- `/bravely task <目标>` 或 `!task <目标>` — 启动带实时进度卡与可视化决策页的任务",
    "- `!status` — 查看 DeepSeek 模型、频道护栏、记忆与产物站状态",
    "- `!rules` 或 `/bravely` — 查看当前频道 `<=100` 行护栏规则卡",
    "- `!model` — 查看 DeepSeek 模型配置、推理档位与切换方式",
    "- `!budget` — 查看当前会话 token 与空闲超时上限",
    "- `!stop` — 立即停止当前会话正在运行的任务",
    "- `!mute` / `!unmute` — 暂停或恢复主动参与（`!mute group` 静音整群）",
    "- `/new` — 重置当前会话上下文",
  ].join("\n");

  return {
    kind: "markdown",
    title: "BravelyShipEve 指令面板",
    text,
  };
}
