export interface ChannelRuleCard {
  channelId: string;
  channel: string;
  owner: string;
  maxLines: number;
  verifyCmd: string;
  allowPaths: string[];
  denyPaths: string[];
  hardRules: string[];
}

export const CHANNEL_RULE_CARDS: Record<string, ChannelRuleCard> = {
  // Real Slack channel in bravely-ship-lab workspace (T0CTD9KAANB)
  "C0CTYC1DVCL": {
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
  },
  // Example additional channel cards
  "C_CHECKOUT_UI": {
    channelId: "C_CHECKOUT_UI",
    channel: "#checkout-ui",
    owner: "frontend",
    maxLines: 100,
    verifyCmd: "npm run typecheck && npm test",
    allowPaths: ["src/ui/**", "src/components/**", "outputs/**"],
    denyPaths: [".github/workflows/**", "infra/prod/**", "src/auth/**"],
    hardRules: [
      "Keep AGENTS.md and DESIGN.md at or below 100 lines.",
      "Audit UI changes against DESIGN.md tokens and hard bans before shipping.",
      "Never weaken tests to turn verify-gate green.",
      "Escalate out-of-scope or architecture trade-offs via an interactive HTML Artifact.",
    ],
  },
  "C_PAYMENTS_API": {
    channelId: "C_PAYMENTS_API",
    channel: "#payments-api",
    owner: "backend",
    maxLines: 100,
    verifyCmd: "pytest -q",
    allowPaths: ["src/api/**", "src/services/**"],
    denyPaths: [".github/workflows/**", "infra/prod/**", "db/migrations/**"],
    hardRules: [
      "Preserve backward-compatible API response schemas.",
      "Require idempotency keys on all mutating endpoints.",
      "Escalate database migrations via a diff HTML Artifact before merging.",
    ],
  },
};

export const DEFAULT_CHANNEL_RULE_CARD: ChannelRuleCard = {
  channelId: "default",
  channel: "#general-engineering",
  owner: "fullstack",
  maxLines: 100,
  verifyCmd: "npm test",
  allowPaths: ["src/**", "projects/**"],
  denyPaths: [".github/workflows/**", "infra/prod/**"],
  hardRules: [
    "No centralized Team Brain; keep channel rules explicit and under 100 lines.",
    "Run channel_rules_lint and design_lock_audit before recommending direct push to main.",
    "For Ask, Show, Review, or Brainstorm, call generate_handoff_artifact instead of posting raw code diffs.",
  ],
};

export function getChannelRuleCard(channelId?: string | null): ChannelRuleCard {
  if (channelId && CHANNEL_RULE_CARDS[channelId]) {
    return CHANNEL_RULE_CARDS[channelId];
  }
  return DEFAULT_CHANNEL_RULE_CARD;
}

export function formatRuleCardPrompt(card: ChannelRuleCard): string {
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
