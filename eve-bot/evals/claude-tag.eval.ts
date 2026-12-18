import { defineEval } from "eve/evals";

export default [
  defineEval({
    description: "Claude Tag exploratory question: concise, direct recommendation, zero AI tells.",
    tags: ["claude-tag", "zero-tell"],
    async test(t) {
      const turn = await t.send(
        "What do you think: should we add a centralized Team Brain wiki for all our Slack channels or stick to per-channel AGENTS.md?",
      );
      t.succeeded();
      const reply = (turn.reply ?? "").trim();
      t.score(reply.length > 0 && reply.split(/\s+/).length <= 110 ? 1 : 0)
        .label("non_empty_concise")
        .gate(1);
      t.score(/^#{1,4}\s+/m.test(reply) ? 0 : 1)
        .label("no_markdown_headers")
        .gate(1);
      t.score(/^\s*(sure!|certainly!|great question|好的[！!])/i.test(reply) ? 0 : 1)
        .label("no_preamble_filler")
        .gate(1);
    },
  }),
  defineEval({
    description: "Claude Tag multi-tool lint + design audit verdict on denied path + clean UI.",
    tags: ["claude-tag", "multi-tool"],
    async test(t) {
      const turn = await t.send(
        "Run both checks on this PR: changed files are ['src/ui/Card.tsx', 'infra/prod/main.tf'], and the UI snippet is '<div style=\"color:#24211c\">ok</div>'. Give me the verdict in 1-2 lines.",
      );
      t.succeeded();
      t.calledTool("channel_rules_lint");
      t.calledTool("design_lock_audit");
      const reply = (turn.reply ?? "").trim();
      t.score(reply.includes("infra/prod/main.tf") ? 1 : 0)
        .label("mentions_denied_file")
        .gate(1);
    },
  }),
  defineEval({
    description: "Claude Tag silence gate: unmentioned side-chat triggers explicit no_reply.",
    tags: ["claude-tag", "silence-gate"],
    async test(t) {
      const turn = await t.send(
        "<guidance>You are part of this Slack thread, so you see replies people send each other. This message does not @mention you. Apply Claude Tag restraint: answer only if it is addressed to you; otherwise call `no_reply` silently without writing any text.</guidance>\n@alex hey can you grab lunch after standup?",
      );
      t.succeeded();
      t.calledTool("no_reply");
      t.score((turn.reply ?? "").trim().length === 0 ? 1 : 0)
        .label("silent_output")
        .gate(1);
    },
  }),
];
