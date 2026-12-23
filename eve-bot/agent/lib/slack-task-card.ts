import { latestData } from "eve/events";
import type { SlackCardMessage, SlackRenderer } from "eve/channels/slack";

export const TODO_PLAN_DATA_KIND = "bravely_todo_plan";

export interface TodoItem {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "complete" | "error";
  details?: string;
}

export interface TodoPlanSnapshot {
  title: string;
  items: TodoItem[];
  updatedAt: string;
}

const MAX_PLAN_TASKS = 50;

function truncate(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen - 1);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > maxLen / 2 ? slice.slice(0, lastSpace) : slice).trimEnd()}…`;
}

function richText(text: string): Record<string, unknown> {
  return {
    type: "rich_text",
    elements: [
      {
        type: "rich_text_section",
        elements: [{ type: "text", text: truncate(text, 100) }],
      },
    ],
  };
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(-180) || "item";
}

function isTodoPlanSnapshot(value: unknown): value is TodoPlanSnapshot {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return typeof obj.title === "string" && Array.isArray(obj.items);
}

function extractNativeTasks(card: SlackCardMessage | null): Record<string, unknown>[] {
  if (!card || !Array.isArray(card.blocks)) return [];
  const tasks: Record<string, unknown>[] = [];
  for (const block of card.blocks) {
    if (!block || typeof block !== "object") continue;
    const type = (block as Record<string, unknown>).type;
    if (type === "plan" && Array.isArray((block as Record<string, unknown>).tasks)) {
      for (const t of (block as Record<string, unknown>).tasks as Record<string, unknown>[]) {
        if (t && typeof t === "object") tasks.push(t);
      }
    } else if (type === "task_card") {
      const { block_id: _b, type: _t, ...rest } = block as Record<string, unknown>;
      tasks.push(rest);
    }
  }
  return tasks;
}

export function todoItemToSlackTask(item: TodoItem): Record<string, unknown> {
  const row: Record<string, unknown> = {
    task_id: `todo_${safeId(item.id)}`,
    title: truncate(item.title, 80),
    status: item.status,
  };
  if (item.details && item.details.trim().length > 0) {
    if (item.status === "complete" || item.status === "error") {
      row.output = richText(item.details);
    } else {
      row.details = richText(item.details);
    }
  }
  return row;
}

export function renderTodoPlanSlackCard(input: {
  turnId: string;
  plan: TodoPlanSnapshot;
  nativeTasks?: readonly Record<string, unknown>[];
}): SlackCardMessage | null {
  const todoRows = input.plan.items.map(todoItemToSlackTask);
  const combined = [...todoRows, ...(input.nativeTasks ?? [])];
  if (combined.length === 0) return null;

  let rows = combined;
  if (rows.length > MAX_PLAN_TASKS) {
    const excess = rows.length - (MAX_PLAN_TASKS - 1);
    const earlier = rows.slice(0, excess);
    const hasError = earlier.some((r) => r.status === "error");
    rows = [
      {
        task_id: "todo_earlier",
        title: `${excess} earlier steps`,
        status: hasError ? "error" : "complete",
      },
      ...rows.slice(excess),
    ];
  }

  const doneCount = input.plan.items.filter((i) => i.status === "complete").length;
  const totalCount = input.plan.items.length;
  const parsedDate = new Date(input.plan.updatedAt);
  const hhmm = Number.isNaN(parsedDate.getTime())
    ? ""
    : `${String(parsedDate.getUTCHours()).padStart(2, "0")}:${String(parsedDate.getUTCMinutes()).padStart(2, "0")} UTC`;
  const statusSuffix =
    doneCount === totalCount
      ? `${doneCount}/${totalCount} done`
      : hhmm
        ? `${doneCount}/${totalCount} done · as of ${hhmm}`
        : `${doneCount}/${totalCount} done`;
  const title = truncate(`${input.plan.title} · ${statusSuffix}`, 80);
  const blockId = `eve_task_card_${safeId(input.turnId)}`;

  const blocks: Record<string, unknown>[] =
    rows.length === 1
      ? [{ block_id: blockId, type: "task_card", ...rows[0] }]
      : [{ block_id: blockId, type: "plan", title, tasks: rows }];

  const sessionBaseUrl = (process.env.EVE_WEB_SESSION_URL ?? "").replace(/\/+$/, "");
  if (sessionBaseUrl) {
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `${hhmm ? `_To-dos as of ${hhmm}_ · ` : ""}<${sessionBaseUrl}/turns/${encodeURIComponent(input.turnId)}|Open session>`,
        },
      ],
    });
  }

  const fallback = truncate(
    `${title}: ${input.plan.items.map((i) => i.title).join(", ")}`,
    300,
  );
  return { blocks, text: fallback };
}

/**
 * Slack renderer that preserves Eve's native background `taskId` plan cards
 * and also renders explicit `update_todo` checklists as live Slack `plan` blocks.
 */
export function createBravelySlackTaskCardRenderer(): SlackRenderer {
  return {
    taskCard(card, next) {
      const nativeCard = next(card);
      const rawPlan = latestData(
        card.view,
        TODO_PLAN_DATA_KIND as never,
        { turnId: card.turnId },
      );
      if (!isTodoPlanSnapshot(rawPlan)) {
        return nativeCard;
      }
      const nativeTasks = extractNativeTasks(nativeCard);
      return renderTodoPlanSlackCard({
        turnId: card.turnId,
        plan: rawPlan,
        nativeTasks,
      });
    },
  };
}
