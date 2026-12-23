import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  TODO_PLAN_DATA_KIND,
  type TodoItem,
  type TodoPlanSnapshot,
} from "../lib/slack-task-card.js";

export const TodoItemSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .describe("Stable short slug for this step, e.g. 'audit-guardrails'."),
  title: z
    .string()
    .min(1)
    .max(120)
    .describe("Short imperative step title shown in the Slack plan card."),
  status: z
    .enum(["pending", "in_progress", "complete", "error"])
    .describe("Current step status."),
  details: z
    .string()
    .max(200)
    .optional()
    .describe("Optional short outcome, blocker, or verification note."),
});

export type { TodoItem, TodoPlanSnapshot };

/**
 * Explicit multi-step Todo checklist tool.
 * Emits a reconciled `bravely_todo_plan` data snapshot onto the active turn stream so
 * Slack's `renderers.taskCard` renders and updates a native Slack Block Kit `plan` card
 * even for single-turn synchronous tool chains (and alongside background `taskId` subagents).
 */
export default defineTool({
  description:
    "Create or update the live Todo checklist for a multi-step or long-running task. " +
    "Pass the full ordered list of steps each time; Slack renders it live as a native plan card.",
  inputSchema: z.object({
    title: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe("Optional heading for the task checklist (e.g. 'Release gate verification')."),
    items: z
      .array(TodoItemSchema)
      .min(1)
      .max(50)
      .describe("Full ordered checklist of steps (at most 50 items to fit Slack plan blocks)."),
  }),
  label: {
    start: (input) => input.title ?? `Updating ${input.items.length}-step plan`,
    complete: (input) => {
      const done = input.items.filter((i) => i.status === "complete").length;
      return `${input.title ?? "Task plan"} (${done}/${input.items.length} done)`;
    },
  },
  async execute(input, ctx) {
    const done = input.items.filter((i) => i.status === "complete").length;
    const failed = input.items.filter((i) => i.status === "error").length;
    const active = input.items.filter((i) => i.status === "in_progress").length;
    const title =
      input.title ??
      (done === input.items.length
        ? `Finished ${input.items.length} steps`
        : `${done} of ${input.items.length} steps done`);

    const snapshot: TodoPlanSnapshot = {
      title,
      items: input.items,
      updatedAt: new Date().toISOString(),
    };

    ctx.emitData(
      TODO_PLAN_DATA_KIND,
      {
        title: snapshot.title,
        updatedAt: snapshot.updatedAt,
        items: snapshot.items.map((item) => ({
          id: item.id,
          title: item.title,
          status: item.status,
          ...(item.details !== undefined ? { details: item.details } : {}),
        })),
      },
      { id: "active-todo-plan" },
    );

    return {
      status: "PASS",
      title,
      summary: {
        total: input.items.length,
        complete: done,
        inProgress: active,
        pending: input.items.length - done - active - failed,
        error: failed,
      },
      items: input.items,
    };
  },
});
