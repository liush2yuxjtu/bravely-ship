import type { SlackModalView, SlackViewSubmitEvent } from "eve/channels/slack";

export const BRAVELY_TASK_MODAL_CALLBACK_ID = "bravely_task_modal";
export const BRAVELY_OPEN_MODAL_ACTION_ID = "bravely_open_task_modal";
export const BRAVELY_SHORTCUT_OPEN_MODAL = "bravely_launch_task";

export type BravelyModalMode = "thread_plan" | "code_channel" | "handoff_artifact";

export interface BravelyTaskModalMetadata {
  channelId: string;
  threadTs?: string;
}

export function buildTaskLauncherModal(input: {
  channelId: string;
  threadTs?: string;
  initialText?: string;
}): SlackModalView {
  const metadata: BravelyTaskModalMetadata = {
    channelId: input.channelId,
    ...(input.threadTs ? { threadTs: input.threadTs } : {}),
  };

  return {
    type: "modal",
    callback_id: BRAVELY_TASK_MODAL_CALLBACK_ID,
    private_metadata: JSON.stringify(metadata),
    title: { type: "plain_text", text: "Bravely Ship Task" },
    submit: { type: "plain_text", text: "Start" },
    close: { type: "plain_text", text: "Cancel" },
    blocks: [
      {
        type: "input",
        block_id: "task_goal_block",
        label: { type: "plain_text", text: "What should @bravely-ship execute?" },
        element: {
          type: "plain_text_input",
          action_id: "task_goal",
          multiline: true,
          ...(input.initialText ? { initial_value: input.initialText.slice(0, 1500) } : {}),
          placeholder: {
            type: "plain_text",
            text: "Describe the release audit, bugfix, or multi-step workflow...",
          },
        },
      },
      {
        type: "input",
        block_id: "task_mode_block",
        label: { type: "plain_text", text: "Execution mode" },
        element: {
          type: "static_select",
          action_id: "task_mode",
          initial_option: {
            text: { type: "plain_text", text: "Live progress checklist in this thread" },
            value: "thread_plan",
          },
          options: [
            {
              text: { type: "plain_text", text: "Live progress checklist in this thread" },
              value: "thread_plan",
            },
            {
              text: { type: "plain_text", text: "Open dedicated coding channel" },
              value: "code_channel",
            },
            {
              text: { type: "plain_text", text: "Share visual rollout decision page" },
              value: "handoff_artifact",
            },
          ],
        },
      },
      {
        type: "input",
        block_id: "code_channel_name_block",
        optional: true,
        label: { type: "plain_text", text: "Code Channel name (optional)" },
        element: {
          type: "plain_text_input",
          action_id: "code_channel_name",
          placeholder: { type: "plain_text", text: "e.g. fix-auth-gate" },
        },
      },
    ],
  };
}

export interface ParsedTaskModalSubmission {
  channelId: string;
  threadTs?: string;
  goal: string;
  mode: BravelyModalMode;
  codeChannelName?: string;
}

export function parseTaskModalSubmission(
  event: Pick<SlackViewSubmitEvent, "privateMetadata" | "values">,
): { ok: true; data: ParsedTaskModalSubmission } | { ok: false; errors: Record<string, string> } {
  const goal = (event.values.task_goal ?? "").trim();
  if (!goal) {
    return {
      ok: false,
      errors: { task_goal_block: "Please enter a task description." },
    };
  }

  let metadata: BravelyTaskModalMetadata = { channelId: "" };
  try {
    if (event.privateMetadata) {
      const parsed = JSON.parse(event.privateMetadata) as Partial<BravelyTaskModalMetadata>;
      if (typeof parsed.channelId === "string") {
        metadata = {
          channelId: parsed.channelId,
          ...(typeof parsed.threadTs === "string" && parsed.threadTs ? { threadTs: parsed.threadTs } : {}),
        };
      }
    }
  } catch {
    // keep default empty channelId
  }

  if (!metadata.channelId) {
    return {
      ok: false,
      errors: { task_goal_block: "Missing target Slack channel context. Re-open from a channel." },
    };
  }

  const rawMode = (event.values.task_mode ?? "thread_plan").trim();
  const mode: BravelyModalMode =
    rawMode === "code_channel" || rawMode === "handoff_artifact" ? rawMode : "thread_plan";
  const codeChannelName = (event.values.code_channel_name ?? "").trim() || undefined;

  return {
    ok: true,
    data: {
      channelId: metadata.channelId,
      threadTs: metadata.threadTs,
      goal,
      mode,
      codeChannelName,
    },
  };
}
